import { prisma } from '@/lib/db';
import { consumeVerificationCode, createOpaqueToken } from '@/lib/verification-code';

/**
 * POST /api/auth/recover/verify-code
 *
 * Step 2 of 3 in the recovery flow: checks the code alone, before the user
 * ever sees a password field. On success, burns the code (single-use, same
 * as before) and exchanges it for a short-lived opaque reset token — the
 * subsequent /confirm call proves it went through this step rather than
 * re-checking the original code, so the code itself is never reusable even
 * if the client held onto it.
 */
export async function POST(request: Request) {
    try {
        const body = await request.json();
        const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
        const code = typeof body.code === 'string' ? body.code.trim() : '';

        if (!email || !code) {
            return Response.json({ error: 'Email and code are required' }, { status: 400 });
        }

        const user = await prisma.user.findUnique({ where: { email } });
        if (!user) {
            // Same shape as an incorrect code — doesn't confirm or deny the account exists.
            return Response.json({ error: 'Incorrect code' }, { status: 401 });
        }

        const result = await consumeVerificationCode(user.id, 'password_reset', code);
        if (!result.ok) {
            return Response.json({ error: result.error || 'Verification failed' }, { status: result.status ?? 400 });
        }

        const resetToken = await createOpaqueToken(user.id, 'password_reset_confirmed');
        return Response.json({ data: { reset_token: resetToken } });
    } catch (error) {
        console.error('Recovery verify-code error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
