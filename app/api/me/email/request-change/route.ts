import { prisma } from '@/lib/db';
import { sendViaConnectedMailbox } from '@/lib/smtp-send';
import { createVerificationCode } from '@/lib/verification-code';
import { getSessionUser } from '@/core/auth/session';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * POST /api/me/email/request-change
 *
 * Step 1 of changing your login email: proves you control the new address
 * before anything changes. Sends a 6-digit code to the NEW email through
 * the tenant's real connected mailbox — if nothing is connected, or the
 * send fails, this fails loudly rather than pretending a code went out
 * that never did.
 */
export async function POST(request: Request) {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser || !sessionUser.tenant_id) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const tenantId = sessionUser.tenant_id;
        const mockUserId = sessionUser.id;

        const body = await request.json();
        const newEmail = typeof body.new_email === 'string' ? body.new_email.trim().toLowerCase() : '';

        if (!newEmail || !EMAIL_PATTERN.test(newEmail)) {
            return Response.json({ error: 'Enter a valid email address' }, { status: 400 });
        }

        const current = await prisma.user.findUnique({ where: { id: mockUserId }, select: { email: true } });
        if (!current) {
            return Response.json({ error: 'User not found' }, { status: 404 });
        }
        if (newEmail === current.email) {
            return Response.json({ error: 'That is already your email address' }, { status: 400 });
        }

        const clash = await prisma.user.findUnique({ where: { email: newEmail } });
        if (clash) {
            return Response.json({ error: 'That email is already in use' }, { status: 409 });
        }

        const code = await createVerificationCode(mockUserId, 'email_change', newEmail);

        const sendResult = await sendViaConnectedMailbox(
            tenantId,
            {
                to: newEmail,
                subject: 'Your Stemlyn verification code',
                text: `Your verification code is ${code}. It expires in 10 minutes.\n\nIf you didn't request this, you can ignore this email — your account email won't change.`,
            },
            'RECOVERY'
        );

        if (!sendResult.sent) {
            // Nothing was actually delivered — don't leave a valid code
            // sitting around for an address that never received it.
            await prisma.verificationCode.deleteMany({ where: { user_id: mockUserId, purpose: 'email_change' } });
            return Response.json(
                { error: sendResult.error || 'Could not send verification email — check your mailbox connection in Settings.' },
                { status: 502 }
            );
        }

        return Response.json({ data: { sent: true, new_email: newEmail } });
    } catch (error) {
        console.error('Request email change error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
