import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/db';
import { setSession } from '@/core/auth/session';

/**
 * POST /api/auth/login
 *
 * Real per-user credential check against User.password_hash.
 */
export async function POST(request: Request) {
    try {
        const { email, password } = await request.json();

        if (!email || !password) {
            return Response.json({ error: 'Email and password are required' }, { status: 400 });
        }

        const user = await prisma.user.findUnique({
            where: { email: email.toLowerCase() },
        });

        if (!user || !(await bcrypt.compare(password, user.password_hash))) {
            return Response.json({ error: 'Invalid email or password' }, { status: 401 });
        }

        await setSession(user.id);

        return Response.json({ success: true });
    } catch (error: unknown) {
        console.error('Login error:', error);
        return Response.json({ error: 'Internal server error' }, { status: 500 });
    }
}
