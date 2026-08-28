export type TicketCategory = 'SALES' | 'LEAD' | 'SUPPORT' | 'COMPLAINT' | 'INFO';

export const TICKET_CATEGORIES: TicketCategory[] = ['SALES', 'LEAD', 'SUPPORT', 'COMPLAINT', 'INFO'];

const CATEGORY_CODE: Record<TicketCategory, string> = {
    SALES: 'SALES',
    LEAD: 'LEAD',
    SUPPORT: 'SUPP',
    COMPLAINT: 'COMP',
    INFO: 'INFO',
};

const HASH_WIDTH = 4;

export function isTicketCategory(value: string | null | undefined): value is TicketCategory {
    return value === 'SALES' || value === 'LEAD' || value === 'SUPPORT' || value === 'COMPLAINT' || value === 'INFO';
}

/**
 * The ticket's display code is computed from (category, ticket_number), never
 * stored — so recategorizing just changes what this returns on the next
 * read, with no second column to keep in sync. Uncategorized tickets fall
 * back to the plain TKT-#### sequence number: no category is ever guessed.
 */
export function formatTicketCode(category: string | null | undefined, ticketNumber: number | null | undefined): string | null {
    if (ticketNumber == null) return null;
    if (!isTicketCategory(category)) return `TKT-${ticketNumber}`;
    const hash = ticketNumber.toString(36).toUpperCase().padStart(HASH_WIDTH, '0');
    return `STM-${CATEGORY_CODE[category]}-${hash}`;
}

/**
 * Resolves anything an agent might paste or type — a category-coded code
 * (STM-SUPP-000P), the plain legacy format (TKT-1017), or bare digits
 * (1017) — back to the underlying ticket_number. This is what makes search
 * tolerant of a code going stale after a recategorization: the numeric
 * segment alone determines identity, regardless of category prefix.
 */
export function parseTicketNumber(raw: string): number | null {
    const trimmed = raw.trim();
    if (!trimmed) return null;

    const tktMatch = trimmed.match(/^TKT-?(\d+)$/i);
    if (tktMatch) return Number(tktMatch[1]);

    const stmMatch = trimmed.match(/^STM-[A-Z]+-([A-Z0-9]+)$/i);
    if (stmMatch) {
        const n = parseInt(stmMatch[1], 36);
        return Number.isNaN(n) ? null : n;
    }

    if (/^\d+$/.test(trimmed)) return Number(trimmed);

    return null;
}
