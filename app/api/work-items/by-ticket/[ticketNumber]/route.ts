import { prisma } from '@/lib/db';
import { parseTicketNumber } from '@/lib/tickets/ticket-code';
import { getSessionUser } from '@/core/auth/session';

/**
 * GET /api/work-items/by-ticket/:ticketNumber
 *
 * Resolves whatever an agent has on hand — a category-coded ticket code
 * (STM-SUPP-000P), the legacy plain format (TKT-1234), or bare digits — to
 * the work item's real id. Parsing by the numeric segment alone means a
 * code that's gone stale after a recategorization still resolves correctly.
 */
export async function GET(
    request: Request,
    { params }: { params: Promise<{ ticketNumber: string }> }
) {
    try {
        const { ticketNumber: raw } = await params;
        const sessionUser = await getSessionUser();
        if (!sessionUser || !sessionUser.tenant_id) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const tenantId = sessionUser.tenant_id;

        const ticketNumber = parseTicketNumber(raw);
        if (ticketNumber == null) {
            return Response.json({ error: 'Invalid ticket ID' }, { status: 400 });
        }

        const event = await prisma.emailEvent.findUnique({
            where: { tenant_id_ticket_number: { tenant_id: tenantId, ticket_number: ticketNumber } },
            select: { id: true },
        });
        if (!event) {
            return Response.json({ error: `No ticket found for "${raw}"` }, { status: 404 });
        }

        return Response.json({ data: { id: event.id } });
    } catch (error) {
        console.error('Ticket lookup error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
