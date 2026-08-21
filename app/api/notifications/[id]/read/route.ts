import { prisma } from '@/lib/db';
import { getSessionUser } from '@/core/auth/session';

/** POST /api/notifications/:id/read — marks one notification read. */
export async function POST(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const mockUserId = sessionUser.id;
        const { id } = await params;

        const notification = await prisma.notification.findUnique({ where: { id } });
        if (!notification || notification.user_id !== mockUserId) {
            return Response.json({ error: 'Notification not found' }, { status: 404 });
        }

        await prisma.notification.update({ where: { id }, data: { read: true } });
        return Response.json({ success: true });
    } catch (error) {
        console.error('Mark notification read error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
