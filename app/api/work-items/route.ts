import { prisma } from '@/lib/db';
import { toWorkItemSummary } from '@/lib/work-item-adapter';

/**
 * GET /api/work-items
 *
 * Real EmailEvent rows, mapped into the WorkItem UI shape. This replaces
 * the demo data in the Email Control Center / Inbox / My Work pages.
 */
export async function GET() {
    try {
        const tenantId = process.env.NEXT_PUBLIC_MOCK_TENANT_ID;
        const events = await prisma.emailEvent.findMany({
            where: { tenant_id: tenantId },
            orderBy: { created_at: 'desc' },
            include: {
                department: { select: { name: true } },
                assigned_user: { select: { full_name: true } },
                messages: { select: { direction: true, sent_at: true, created_at: true } },
            },
        });

        const data = events.map(toWorkItemSummary);
        return Response.json({ data });
    } catch (error) {
        console.error('List work items error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
