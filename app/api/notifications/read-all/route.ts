import { prisma } from '@/lib/db';
import { getSessionUser } from '@/core/auth/session';

/** POST /api/notifications/read-all — marks all of the current user's notifications read. */
export async function POST() {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const mockUserId = sessionUser.id;

        await prisma.notification.updateMany({
            where: { user_id: mockUserId, read: false },
            data: { read: true },
        });

        return Response.json({ success: true });
    } catch (error) {
        console.error('Mark all notifications read error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
