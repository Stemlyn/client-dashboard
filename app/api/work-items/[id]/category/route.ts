import { prisma } from '@/lib/db';
import { recordActivity } from '@/lib/work-item-activity';
import { formatTicketCode, isTicketCategory } from '@/lib/tickets/ticket-code';
import { getSessionUser } from '@/core/auth/session';

/**
 * POST /api/work-items/:id/category
 *
 * Manually assigns a ticket's category (Sales/Lead/Support/Complaint/Info) —
 * nothing is auto-guessed. Setting it changes what the ticket's display
 * code computes to (see lib/tickets/ticket-code.ts); the previous code is
 * preserved as a "recategorized" activity entry rather than a second
 * stored column, so there's nothing to keep in sync.
 */
export async function POST(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { id } = await params;
        const sessionUser = await getSessionUser();
        if (!sessionUser) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const actorUserId = sessionUser.id;

        const body = await request.json();
        const { category } = body;

        if (!isTicketCategory(category)) {
            return Response.json({ error: 'category must be SALES, LEAD, SUPPORT, COMPLAINT, or INFO' }, { status: 400 });
        }

        const event = await prisma.emailEvent.findUnique({
            where: { id },
            select: { tenant_id: true, category: true, ticket_number: true },
        });
        if (!event) {
            return Response.json({ error: 'Work item not found' }, { status: 404 });
        }

        const previousCode = formatTicketCode(event.category, event.ticket_number) ?? 'Uncategorized';

        await prisma.emailEvent.update({
            where: { id },
            data: { category },
        });

        const newCode = formatTicketCode(category, event.ticket_number);

        await recordActivity({
            tenantId: event.tenant_id,
            emailEventId: id,
            actorUserId,
            action: 'recategorized',
            fromValue: previousCode,
            toValue: newCode,
        });

        return Response.json({ message: 'Category assigned', data: { ticketCode: newCode } }, { status: 200 });
    } catch (error) {
        console.error('Category assignment error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}

/**
 * DELETE /api/work-items/:id/category
 *
 * Clears a category back to "None" — the ticket reverts to its plain
 * TKT-#### code. Also recorded, so the timeline shows exactly when and by
 * whom a categorization was undone.
 */
export async function DELETE(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { id } = await params;
        const sessionUser = await getSessionUser();
        if (!sessionUser) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const actorUserId = sessionUser.id;

        const event = await prisma.emailEvent.findUnique({
            where: { id },
            select: { tenant_id: true, category: true, ticket_number: true },
        });
        if (!event) {
            return Response.json({ error: 'Work item not found' }, { status: 404 });
        }
        if (!event.category) {
            return Response.json({ error: 'Already uncategorized' }, { status: 400 });
        }

        const previousCode = formatTicketCode(event.category, event.ticket_number) ?? 'Uncategorized';

        await prisma.emailEvent.update({
            where: { id },
            data: { category: null },
        });

        const newCode = formatTicketCode(null, event.ticket_number);

        await recordActivity({
            tenantId: event.tenant_id,
            emailEventId: id,
            actorUserId,
            action: 'recategorized',
            fromValue: previousCode,
            toValue: newCode ?? 'Uncategorized',
        });

        return Response.json({ message: 'Category cleared', data: { ticketCode: newCode } }, { status: 200 });
    } catch (error) {
        console.error('Category clear error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
