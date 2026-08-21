import { prisma } from '@/lib/db';
import { sendViaConnectedMailbox } from '@/lib/smtp-send';
import { createVerificationCode } from '@/lib/verification-code';
import { getSessionUser } from '@/core/auth/session';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * POST /api/me/recovery-email/request
 *
 * Proves control of a backup address before it can be used for account
 * recovery — sends a code to it through the real connected mailbox,
 * same mechanics as the login-email change flow.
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
        const recoveryEmail = typeof body.recovery_email === 'string' ? body.recovery_email.trim().toLowerCase() : '';

        if (!recoveryEmail || !EMAIL_PATTERN.test(recoveryEmail)) {
            return Response.json({ error: 'Enter a valid email address' }, { status: 400 });
        }

        const current = await prisma.user.findUnique({ where: { id: mockUserId }, select: { email: true } });
        if (!current) {
            return Response.json({ error: 'User not found' }, { status: 404 });
        }
        if (recoveryEmail === current.email) {
            return Response.json({ error: 'Use a different address than your login email' }, { status: 400 });
        }

        const code = await createVerificationCode(mockUserId, 'recovery_email', recoveryEmail);

        const sendResult = await sendViaConnectedMailbox(
            tenantId,
            {
                to: recoveryEmail,
                subject: 'Verify your Stemlyn recovery email',
                text: `Your verification code is ${code}. It expires in 10 minutes.\n\nSomeone added this address as a recovery email on their Stemlyn account. If that wasn't you, you can ignore this.`,
            },
            'RECOVERY'
        );

        if (!sendResult.sent) {
            await prisma.verificationCode.deleteMany({ where: { user_id: mockUserId, purpose: 'recovery_email' } });
            return Response.json(
                { error: sendResult.error || 'Could not send verification email — check your mailbox connection in Settings.' },
                { status: 502 }
            );
        }

        return Response.json({ data: { sent: true, recovery_email: recoveryEmail } });
    } catch (error) {
        console.error('Request recovery email error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
