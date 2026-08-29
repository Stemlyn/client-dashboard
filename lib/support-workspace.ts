// lib/support-workspace.ts
import type { WorkItemSummary, Priority, WorkItemStatus } from '../types/work-item.ts';

export interface SupportTicketRow {
    id: string;
    ticketCode: string | null;
    subject: string;
    priority: Priority;
    lastActivityAt: string;
    status: WorkItemStatus;
}

export interface SupportCustomerGroup {
    customerEmail: string;
    customerName: string;
    openTickets: SupportTicketRow[];
    resolvedTickets: SupportTicketRow[];
    mostRecentActivityAt: string;
}

const RESOLVED_STATUSES = new Set<WorkItemStatus>(['RESOLVED', 'CLOSED']);

function toTicketRow(item: WorkItemSummary): SupportTicketRow {
    return {
        id: item.id,
        ticketCode: item.ticketCode,
        subject: item.subject,
        priority: item.priority,
        lastActivityAt: item.lastActivityAt,
        status: item.status,
    };
}

/**
 * Filters a full work-item list down to Support cases (category ===
 * 'SUPPORT' — the explicit, manually-set field, not the AI-derived
 * intent or the looser derived `type`), groups them by customer email
 * (case-insensitively — an empty/missing email buckets together under
 * "Unknown sender", one group, not one group per ticket), splits each
 * group's tickets into open vs. resolved (RESOLVED | CLOSED), and sorts
 * both the tickets within a group and the groups themselves by most
 * recent activity, descending. A group's own "most recent activity"
 * considers every ticket in it — open or resolved — not just the open
 * ones, so a customer whose only recent contact was a now-resolved
 * ticket doesn't silently sink to the bottom. A group's displayed name
 * falls back to any ticket in the group with a non-empty customerName,
 * not just the most recently active one.
 */
export function groupSupportTickets(items: WorkItemSummary[]): SupportCustomerGroup[] {
    const supportItems = items.filter((item) => item.category === 'SUPPORT');

    // Grouping key is case-insensitive (jane@example.com and Jane@Example.com
    // are the same customer), but the *displayed* email preserves real casing.
    const byEmail = new Map<string, WorkItemSummary[]>();
    for (const item of supportItems) {
        const key = item.customerEmail.trim().toLowerCase();
        const existing = byEmail.get(key);
        if (existing) {
            existing.push(item);
        } else {
            byEmail.set(key, [item]);
        }
    }

    const groups: SupportCustomerGroup[] = [];
    for (const groupItems of byEmail.values()) {
        const sorted = [...groupItems].sort(
            (a, b) => new Date(b.lastActivityAt).getTime() - new Date(a.lastActivityAt).getTime()
        );
        const openTickets = sorted.filter((item) => !RESOLVED_STATUSES.has(item.status)).map(toTicketRow);
        const resolvedTickets = sorted.filter((item) => RESOLVED_STATUSES.has(item.status)).map(toTicketRow);
        const first = sorted[0];
        // Fall back to any non-empty name in the group, not just the most
        // recent ticket's — an older ticket may carry the real name while
        // the latest one has a blank customerName.
        const namedItem = groupItems.find((item) => item.customerName.trim());

        groups.push({
            customerEmail: groupItems[0].customerEmail.trim(),
            customerName: namedItem?.customerName.trim() ?? 'Unknown sender',
            openTickets,
            resolvedTickets,
            mostRecentActivityAt: first.lastActivityAt,
        });
    }

    return groups.sort(
        (a, b) => new Date(b.mostRecentActivityAt).getTime() - new Date(a.mostRecentActivityAt).getTime()
    );
}
