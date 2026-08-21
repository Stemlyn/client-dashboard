import { prisma } from '@/lib/db';
import { consumeVerificationCode } from '@/lib/verification-code';
import { getSessionUser } from '@/core/auth/session';

/**
 * POST /api/me/email/confirm-change
 *
 * Step 2: verifies the code sent to the new address, then commits the
 * email change to User.email.
 */
export async function POST(request: Request) {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }

        const body = await request.json();
        const code = typeof body.code === 'string' ? body.code.trim() : '';
        if (!code) {
            return Response.json({ error: 'Enter the verification code' }, { status: 400 });
        }

        const result = await consumeVerificationCode(sessionUser.id, 'email_change', code);
        if (!result.ok || !result.target) {
            return Response.json({ error: result.error || 'Verification failed' }, { status: result.status ?? 400 });
        }
        const newEmail = result.target;

        const user = await prisma.user.update({
            where: { id: sessionUser.id },
            data: { email: newEmail },
            select: { email: true, full_name: true },
        });

        return Response.json({ data: user });
    } catch (error) {
        console.error('Confirm email change error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
