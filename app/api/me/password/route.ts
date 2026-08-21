import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/db';
import { getSessionUser } from '@/core/auth/session';

/**
 * POST /api/me/password
 *
 * Changes the current user's login password. Verifies the current
 * password against User.password_hash before writing a new bcrypt hash.
 */
export async function POST(request: Request) {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }

        const body = await request.json();
        const { current_password, new_password } = body;

        if (!current_password || !new_password) {
            return Response.json({ error: 'Current and new password are required' }, { status: 400 });
        }
        if (typeof new_password !== 'string' || new_password.length < 8) {
            return Response.json({ error: 'New password must be at least 8 characters' }, { status: 400 });
        }

        const currentValid = await bcrypt.compare(current_password, sessionUser.password_hash);
        if (!currentValid) {
            return Response.json({ error: 'Current password is incorrect' }, { status: 401 });
        }

        const newHash = await bcrypt.hash(new_password, 10);
        await prisma.user.update({
            where: { id: sessionUser.id },
            data: { password_hash: newHash },
        });

        return Response.json({ success: true });
    } catch (error) {
        console.error('Change password error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
