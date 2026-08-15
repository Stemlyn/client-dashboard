import type { Prisma } from '@prisma/client';

/**
 * Allocates the next human-readable ticket number for a tenant (displayed
 * as TKT-####). Must be called with a transaction client so the read of
 * `next_ticket_number` and the increment happen atomically — two tickets
 * created at the same instant must never get the same number. SQLite has
 * no native per-tenant sequence type, so the counter lives directly on
 * Tenant instead.
 */
export async function allocateTicketNumber(tx: Prisma.TransactionClient, tenantId: string): Promise<number> {
    const tenant = await tx.tenant.update({
        where: { id: tenantId },
        data: { next_ticket_number: { increment: 1 } },
        select: { next_ticket_number: true },
    });
    return tenant.next_ticket_number - 1;
}

export function formatTicketNumber(ticketNumber: number | null | undefined): string | null {
    return ticketNumber ? `TKT-${ticketNumber}` : null;
}
