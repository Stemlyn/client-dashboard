import { prisma } from '@/lib/db';

/** POST /api/notifications/read-all — marks all of the current user's notifications read. */
export async function POST() {
    try {
        const mockUserId = process.env.NEXT_PUBLIC_MOCK_USER_ID;
        if (!mockUserId) {
            return Response.json({ error: 'Mock user not configured' }, { status: 500 });
        }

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
