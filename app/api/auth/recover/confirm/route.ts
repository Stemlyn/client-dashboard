import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/db';
import { consumeVerificationCode } from '@/lib/verification-code';

/**
 * POST /api/auth/recover/confirm
 *
 * Step 3 of the unauthenticated recovery flow: takes the opaque reset
 * token minted by /verify-code (not the original 6-digit code — that was
 * already burned there) and sets a new password on the matching
 * TempAuthUser login credential (creating it if this account never had
 * one — same as the admin reset-password path).
 */
export async function POST(request: Request) {
    try {
        const body = await request.json();
        const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
        const resetToken = typeof body.reset_token === 'string' ? body.reset_token.trim() : '';
        const newPassword = typeof body.new_password === 'string' ? body.new_password : '';

        if (!email || !resetToken) {
            return Response.json({ error: 'Email and reset token are required' }, { status: 400 });
        }
        if (newPassword.length < 8) {
            return Response.json({ error: 'New password must be at least 8 characters' }, { status: 400 });
        }

        const user = await prisma.user.findUnique({ where: { email } });
        if (!user) {
            return Response.json({ error: 'Session expired — start over' }, { status: 401 });
        }

        const result = await consumeVerificationCode(user.id, 'password_reset_confirmed', resetToken);
        if (!result.ok) {
            return Response.json({ error: 'Session expired — start over' }, { status: result.status ?? 400 });
        }

        const passwordHash = await bcrypt.hash(newPassword, 10);
        await prisma.tempAuthUser.upsert({
            where: { email },
            update: { password: passwordHash },
            create: { email, password: passwordHash },
        });

        return Response.json({ data: { success: true } });
    } catch (error) {
        console.error('Recovery confirm error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
