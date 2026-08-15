import { prisma } from '@/lib/db';
import { consumeVerificationCode } from '@/lib/verification-code';

/**
 * POST /api/me/recovery-email/confirm
 *
 * Verifies the code and marks the recovery email as usable for account
 * recovery. Until this succeeds, recovery_email_verified stays false and
 * /api/auth/recover/request won't send anything to it.
 */
export async function POST(request: Request) {
    try {
        const mockUserId = process.env.NEXT_PUBLIC_MOCK_USER_ID;
        if (!mockUserId) {
            return Response.json({ error: 'Mock user not configured' }, { status: 500 });
        }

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
