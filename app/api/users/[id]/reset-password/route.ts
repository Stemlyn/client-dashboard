import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/db';

/**
 * POST /api/users/:id/reset-password
 *
 * Admin action: sets a brand-new random password for any user's login,
 * same generation approach as /api/users/invite. The plaintext password
 * is returned exactly once in this response — it is never stored, only
 * its bcrypt hash is. Whoever calls this must relay it to the user
 * themselves; there's no way to retrieve it again after this response.
 */
export async function POST(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { id } = await params;

        const user = await prisma.user.findUnique({ where: { id }, select: { email: true, full_name: true } });
        if (!user) {
            return Response.json({ error: 'User not found' }, { status: 404 });
        }

        const temporaryPassword = crypto.randomBytes(9).toString('base64url');
        const passwordHash = await bcrypt.hash(temporaryPassword, 10);
        const normalizedEmail = user.email.toLowerCase();

        await prisma.tempAuthUser.upsert({
            where: { email: normalizedEmail },
            update: { password: passwordHash },
            create: { email: normalizedEmail, password: passwordHash },
        });

        return Response.json({
            data: {
                email: user.email,
                full_name: user.full_name,
                temporary_password: temporaryPassword,
            },
        });
    } catch (error) {
        console.error('Reset password error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
