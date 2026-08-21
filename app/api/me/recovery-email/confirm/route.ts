import { prisma } from '@/lib/db';
import { consumeVerificationCode } from '@/lib/verification-code';
import { getSessionUser } from '@/core/auth/session';

/**
 * POST /api/me/recovery-email/confirm
 *
 * Verifies the code and marks the recovery email as usable for account
 * recovery. Until this succeeds, recovery_email_verified stays false and
 * /api/auth/recover/request won't send anything to it.
 */
export async function POST(request: Request) {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const mockUserId = sessionUser.id;

        const body = await request.json();
        const code = typeof body.code === 'string' ? body.code.trim() : '';
        if (!code) {
            return Response.json({ error: 'Enter the verification code' }, { status: 400 });
        }

        const result = await consumeVerificationCode(mockUserId, 'recovery_email', code);
        if (!result.ok || !result.target) {
            return Response.json({ error: result.error || 'Verification failed' }, { status: result.status ?? 400 });
        }

        const user = await prisma.user.update({
            where: { id: mockUserId },
            data: { recovery_email: result.target, recovery_email_verified: true },
            select: { recovery_email: true, recovery_email_verified: true },
        });

        return Response.json({ data: user });
    } catch (error) {
        console.error('Confirm recovery email error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
