import { prisma } from '@/lib/db';
import { getSessionUser } from '@/core/auth/session';

/** DELETE /api/me/recovery-email — unlinks the current recovery email. */
export async function DELETE() {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }

        await prisma.user.update({
            where: { id: sessionUser.id },
            data: { recovery_email: null, recovery_email_verified: false },
        });

        return Response.json({ success: true });
    } catch (error) {
        console.error('Remove recovery email error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
