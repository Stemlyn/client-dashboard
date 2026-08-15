import { prisma } from '@/lib/db';

/**
 * GET /api/notifications
 *
 * Recent notifications for the current mock user, newest first, plus the
 * real unread count (used for the bell badge and tab title).
 */
export async function GET() {
    try {
        const mockUserId = process.env.NEXT_PUBLIC_MOCK_USER_ID;
        if (!mockUserId) {
            return Response.json({ error: 'Mock user not configured' }, { status: 500 });
        }

        const [items, unreadCount] = await Promise.all([
            prisma.notification.findMany({
                where: { user_id: mockUserId },
                orderBy: { created_at: 'desc' },
                take: 30,
            }),
            prisma.notification.count({ where: { user_id: mockUserId, read: false } }),
        ]);

        return Response.json({ data: items, unreadCount });
    } catch (error) {
        console.error('List notifications error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
