import { prisma } from '@/lib/db';
import { toWorkItemDetail } from '@/lib/work-item-adapter';

/**
 * GET /api/work-items/:id
 *
 * Real EmailEvent + its real EmailMessage thread, mapped into WorkItemDetail.
 */
export async function GET(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { id } = await params;

        const event = await prisma.emailEvent.findUnique({
            where: { id },
            include: {
                department: { select: { name: true } },
                assigned_user: { select: { full_name: true } },
                messages: { orderBy: { created_at: 'asc' }, include: { attachments: true } },
                activities: { orderBy: { created_at: 'asc' } },
                attachments: true,
            },
        });

        if (!event) {
            return Response.json({ error: 'Work item not found' }, { status: 404 });
        }

        const data = toWorkItemDetail(event, event.messages, event.activities);
        return Response.json({ data });
    } catch (error) {
        console.error('Get work item error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
