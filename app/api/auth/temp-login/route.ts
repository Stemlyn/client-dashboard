import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/db';
import { setDemoSession } from '@/core/auth/session';

/**
 * TEMP AUTH WORKAROUND – REMOVE BEFORE MULTI-USER / PROD SCALE
 *
 * POST /api/auth/login
 *
 * Simple credential check against temp_auth_users table.
 */
export async function POST(request: Request) {
    try {
        const { email, password } = await request.json();

        if (!email || !password) {
            return Response.json({ error: 'Email and password are required' }, { status: 400 });
        }

        const user = await prisma.tempAuthUser.findUnique({
            where: { email: email.toLowerCase() },
        });

        if (!user || !(await bcrypt.compare(password, user.password))) {
            return Response.json({ error: 'Invalid email or password' }, { status: 401 });
        }

        // Set a demo session cookie
        await setDemoSession();

        return Response.json({ success: true });
    } catch (error: unknown) {
        console.error('Login error:', error);
        return Response.json({ error: 'Internal server error' }, { status: 500 });
    }
}
