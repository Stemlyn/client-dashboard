import { prisma } from '@/lib/db';

/** POST /api/notifications/:id/read — marks one notification read. */
export async function POST(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const mockUserId = process.env.NEXT_PUBLIC_MOCK_USER_ID;
        if (!mockUserId) {
            return Response.json({ error: 'Mock user not configured' }, { status: 500 });
        }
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
