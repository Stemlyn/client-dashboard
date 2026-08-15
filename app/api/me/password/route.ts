import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/db';

/**
 * POST /api/me/password
 *
 * Changes the current user's login password. Verifies the current
 * password against the real TempAuthUser row (matched by email — see
 * /api/auth/temp-login) before writing a new bcrypt hash, same as any
 * real change-password flow.
 */
export async function POST(request: Request) {
    try {
        const mockUserId = process.env.NEXT_PUBLIC_MOCK_USER_ID;
        if (!mockUserId) {
            return Response.json({ error: 'Mock user not configured' }, { status: 500 });
        }

        const body = await request.json();
        const { current_password, new_password } = body;

        if (!current_password || !new_password) {
            return Response.json({ error: 'Current and new password are required' }, { status: 400 });
        }
        if (typeof new_password !== 'string' || new_password.length < 8) {
            return Response.json({ error: 'New password must be at least 8 characters' }, { status: 400 });
        }

        const user = await prisma.user.findUnique({ where: { id: mockUserId }, select: { email: true } });
        if (!user) {
            return Response.json({ error: 'User not found' }, { status: 404 });
        }

        const authRecord = await prisma.tempAuthUser.findUnique({ where: { email: user.email.toLowerCase() } });
        if (!authRecord) {
            return Response.json(
                { error: 'No password is set for this account yet — ask an admin to invite you a login.' },
                { status: 404 }
            );
        }

        const currentValid = await bcrypt.compare(current_password, authRecord.password);
        if (!currentValid) {
            return Response.json({ error: 'Current password is incorrect' }, { status: 401 });
        }

        const newHash = await bcrypt.hash(new_password, 10);
        await prisma.tempAuthUser.update({
            where: { email: authRecord.email },
            data: { password: newHash },
        });

        return Response.json({ success: true });
    } catch (error) {
        console.error('Change password error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
