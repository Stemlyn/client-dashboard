# Support Workspace Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the `/support` page's "hasn't been built yet" stub with a real workspace listing this tenant's Support tickets (`category === 'SUPPORT'`), grouped by customer, with a searchable/filterable UI.

**Architecture:** A pure, unit-tested `groupSupportTickets()` function (filter → group by customer → split open/resolved → sort) consumes the existing `useWorkItems()` hook's data unchanged — no new API route, no schema changes. The page itself is one self-contained client component, following this codebase's established single-file-page convention (e.g. the Knowledge Base settings page), reusing the app's *existing* priority color convention (`PriorityBadge`'s rose/amber/zinc scheme, not a newly-invented one) and the existing `timeAgo()` relative-time pattern already used elsewhere.

**Tech Stack:** Next.js client component, `@tanstack/react-query` (via the existing `useWorkItems()` hook), `node --test` for the pure function, Tailwind.

---

## File-by-file scope summary

**New:** `lib/support-workspace.ts` (pure grouping logic), `lib/support-workspace.test.ts`.
**Modified:** `app/(dashboard)/support/page.tsx` (replaces the `ComingSoon` stub entirely).
**Never touched:** `types/work-item.ts`, `hooks/useWorkItems.ts`, `app/api/work-items/route.ts`, `components/email/work-item-row.tsx`, `components/email/priority-badge.tsx` — all reused/read, none modified.

**One reconciliation with the design spec, made explicit here:** §5 of the design spec described priority dots as "red/critical, orange/high, blue/medium, dim/low." Research for this plan found the app already has an established priority color convention (`components/email/priority-badge.tsx`): `CRITICAL: rose-500`, `HIGH: amber-500`, `MEDIUM: zinc-300/zinc-500`, `LOW: zinc-500/zinc-800` — no blue anywhere in this app's existing priority UI. This plan uses the **real, existing** convention (visual consistency with every other page that shows priority) rather than the spec's off-the-cuff "blue" guess, keeping the glow-dot *treatment* (a small circle, with a soft box-shadow glow on CRITICAL/HIGH) but not inventing a new color that nothing else in the app uses.

---

### Task 1: `lib/support-workspace.ts` — pure grouping logic

**Files:**
- Create: `lib/support-workspace.ts`
- Create: `lib/support-workspace.test.ts`

- [ ] **Step 1: Write the failing tests**

```ts
// lib/support-workspace.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupSupportTickets } from './support-workspace.ts';
import type { WorkItemSummary } from '../types/work-item.ts';

function makeItem(overrides: Partial<WorkItemSummary> = {}): WorkItemSummary {
    return {
        id: 'id-1',
        ticketNumber: 1001,
        category: 'SUPPORT',
        ticketCode: 'STM-SUPP-0001',
        priority: 'MEDIUM',
        customerName: 'A Customer',
        customerEmail: 'customer@example.com',
        subject: 'A subject',
        type: 'SUPPORT',
        department: 'Customer Support',
        assigneeName: null,
        status: 'OPENED',
        sla: {
            metric: 'FIRST_RESPONSE', label: 'First response', startedAt: '2026-08-01T00:00:00Z',
            dueAt: '2026-08-02T00:00:00Z', completedAt: null, status: 'RUNNING',
            remainingMinutes: 60, overdueMinutes: null, percentElapsed: 50,
        },
        escalated: false,
        lastActivityAt: '2026-08-01T00:00:00Z',
        hasDraft: false,
        isCompose: false,
        channel: 'EMAIL',
        preview: null,
        withinWindow: null,
        windowExpiresAt: null,
        windowRemainingMinutes: null,
        atRisk: false,
        nextAction: null,
        escalationState: 'ACTIVE',
        aiSignal: null,
        needsAttention: false,
        ...overrides,
    };
}

test('groupSupportTickets: filters out anything that is not category SUPPORT', () => {
    const items = [
        makeItem({ id: 'a', category: 'SUPPORT' }),
        makeItem({ id: 'b', category: 'SALES' }),
        makeItem({ id: 'c', category: 'LEAD' }),
        makeItem({ id: 'd', category: null }),
    ];
    const groups = groupSupportTickets(items);
    const allTicketIds = groups.flatMap((g) => [...g.openTickets, ...g.resolvedTickets]).map((t) => t.id);
    assert.deepEqual(allTicketIds, ['a']);
});

test('groupSupportTickets: groups tickets by customerEmail', () => {
    const items = [
        makeItem({ id: 'a', customerEmail: 'x@example.com', customerName: 'X' }),
        makeItem({ id: 'b', customerEmail: 'x@example.com', customerName: 'X' }),
        makeItem({ id: 'c', customerEmail: 'y@example.com', customerName: 'Y' }),
    ];
    const groups = groupSupportTickets(items);
    assert.equal(groups.length, 2);
    const xGroup = groups.find((g) => g.customerEmail === 'x@example.com')!;
    assert.equal(xGroup.openTickets.length, 2);
});

test('groupSupportTickets: a missing/empty customerEmail buckets under "Unknown sender", not one group per ticket', () => {
    const items = [
        makeItem({ id: 'a', customerEmail: '', customerName: '' }),
        makeItem({ id: 'b', customerEmail: '', customerName: '' }),
    ];
    const groups = groupSupportTickets(items);
    assert.equal(groups.length, 1);
    assert.equal(groups[0].customerName, 'Unknown sender');
    assert.equal(groups[0].openTickets.length, 2);
});

test('groupSupportTickets: splits RESOLVED and CLOSED into resolvedTickets, everything else into openTickets', () => {
    const items = [
        makeItem({ id: 'a', status: 'OPENED' }),
        makeItem({ id: 'b', status: 'ACKNOWLEDGED' }),
        makeItem({ id: 'c', status: 'RESPONDED' }),
        makeItem({ id: 'd', status: 'RESOLVED' }),
        makeItem({ id: 'e', status: 'CLOSED' }),
    ];
    const groups = groupSupportTickets(items);
    assert.equal(groups.length, 1);
    assert.deepEqual(groups[0].openTickets.map((t) => t.id).sort(), ['a', 'b', 'c']);
    assert.deepEqual(groups[0].resolvedTickets.map((t) => t.id).sort(), ['d', 'e']);
});

test('groupSupportTickets: sorts tickets within a group by lastActivityAt descending', () => {
    const items = [
        makeItem({ id: 'old', lastActivityAt: '2026-08-01T00:00:00Z' }),
        makeItem({ id: 'new', lastActivityAt: '2026-08-03T00:00:00Z' }),
        makeItem({ id: 'mid', lastActivityAt: '2026-08-02T00:00:00Z' }),
    ];
    const groups = groupSupportTickets(items);
    assert.deepEqual(groups[0].openTickets.map((t) => t.id), ['new', 'mid', 'old']);
});

test('groupSupportTickets: sorts groups themselves by their most recent activity descending', () => {
    const items = [
        makeItem({ id: 'a', customerEmail: 'stale@example.com', customerName: 'Stale', lastActivityAt: '2026-08-01T00:00:00Z' }),
        makeItem({ id: 'b', customerEmail: 'fresh@example.com', customerName: 'Fresh', lastActivityAt: '2026-08-05T00:00:00Z' }),
    ];
    const groups = groupSupportTickets(items);
    assert.deepEqual(groups.map((g) => g.customerEmail), ['fresh@example.com', 'stale@example.com']);
});

test('groupSupportTickets: a group\'s most-recent-activity considers both open and resolved tickets', () => {
    const items = [
        makeItem({ id: 'a', customerEmail: 'x@example.com', customerName: 'X', status: 'OPENED', lastActivityAt: '2026-08-01T00:00:00Z' }),
        makeItem({ id: 'b', customerEmail: 'x@example.com', customerName: 'X', status: 'RESOLVED', lastActivityAt: '2026-08-10T00:00:00Z' }),
        makeItem({ id: 'c', customerEmail: 'y@example.com', customerName: 'Y', status: 'OPENED', lastActivityAt: '2026-08-05T00:00:00Z' }),
    ];
    const groups = groupSupportTickets(items);
    // x's resolved ticket (Aug 10) is more recent than y's open ticket (Aug 5),
    // so x sorts first even though the most-recent activity was on a resolved ticket.
    assert.deepEqual(groups.map((g) => g.customerEmail), ['x@example.com', 'y@example.com']);
});

test('groupSupportTickets: an empty input returns an empty array', () => {
    assert.deepEqual(groupSupportTickets([]), []);
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `node --test lib/support-workspace.test.ts`
Expected: FAIL — module doesn't exist yet.

- [ ] **Step 3: Implement**

```ts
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
 * (an empty/missing email buckets together under "Unknown sender" —
 * one group, not one group per ticket), splits each group's tickets
 * into open vs. resolved (RESOLVED | CLOSED), and sorts both the
 * tickets within a group and the groups themselves by most recent
 * activity, descending. A group's own "most recent activity" considers
 * every ticket in it — open or resolved — not just the open ones, so a
 * customer whose only recent contact was a now-resolved ticket doesn't
 * silently sink to the bottom.
 */
export function groupSupportTickets(items: WorkItemSummary[]): SupportCustomerGroup[] {
    const supportItems = items.filter((item) => item.category === 'SUPPORT');

    const byEmail = new Map<string, WorkItemSummary[]>();
    for (const item of supportItems) {
        const key = item.customerEmail.trim() || 'unknown-sender';
        const existing = byEmail.get(key);
        if (existing) {
            existing.push(item);
        } else {
            byEmail.set(key, [item]);
        }
    }

    const groups: SupportCustomerGroup[] = [];
    for (const [key, groupItems] of byEmail) {
        const sorted = [...groupItems].sort(
            (a, b) => new Date(b.lastActivityAt).getTime() - new Date(a.lastActivityAt).getTime()
        );
        const openTickets = sorted.filter((item) => !RESOLVED_STATUSES.has(item.status)).map(toTicketRow);
        const resolvedTickets = sorted.filter((item) => RESOLVED_STATUSES.has(item.status)).map(toTicketRow);
        const first = sorted[0];

        groups.push({
            customerEmail: key === 'unknown-sender' ? '' : key,
            customerName: first.customerName.trim() || 'Unknown sender',
            openTickets,
            resolvedTickets,
            mostRecentActivityAt: first.lastActivityAt,
        });
    }

    return groups.sort(
        (a, b) => new Date(b.mostRecentActivityAt).getTime() - new Date(a.mostRecentActivityAt).getTime()
    );
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `node --test lib/support-workspace.test.ts`
Expected: `# pass 8`

- [ ] **Step 5: Full regression + commit**

Run: `npx tsc --noEmit` — expect clean.
Run: `find . -name "*.test.ts" -not -path "*/node_modules/*" | xargs node --test 2>&1 | tail -15` — report the running total (expect 152 + 8 = 160).

```bash
git add lib/support-workspace.ts lib/support-workspace.test.ts
git commit -m "feat(support): add pure groupSupportTickets logic, filtering/grouping/sorting Support tickets by customer"
```

---

### Task 2: `app/(dashboard)/support/page.tsx` — the workspace page

**Files:**
- Modify: `app/(dashboard)/support/page.tsx` (full replacement of the current stub)

- [ ] **Step 1: Replace the stub with the real page**

Find the exact current file:

```tsx
import { LifeBuoy } from 'lucide-react';
import { ComingSoon } from '@/components/ui/coming-soon';

export default function SupportPage() {
    return (
        <ComingSoon
            icon={LifeBuoy}
            title="Support"
            description="Support case workspace, grouped by customer and issue type."
        />
    );
}
```

Replace with:

```tsx
"use client";

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { LifeBuoy, Search } from 'lucide-react';
import { cn } from '@/components/ui/dashboard-components';
import { useWorkItems } from '@/hooks/useWorkItems';
import { groupSupportTickets, type SupportCustomerGroup, type SupportTicketRow } from '@/lib/support-workspace';
import type { Priority } from '@/types/work-item';

// Same rose/amber/zinc/zinc convention as components/email/priority-badge.tsx
// (the app-wide priority color scheme) — a soft glow on CRITICAL/HIGH only,
// matching how urgency is visually weighted everywhere else in this app.
const PRIORITY_DOT_CLASS: Record<Priority, string> = {
    CRITICAL: 'bg-rose-500 shadow-[0_0_6px_rgba(244,63,94,0.7)]',
    HIGH: 'bg-amber-500 shadow-[0_0_6px_rgba(245,158,11,0.6)]',
    MEDIUM: 'bg-zinc-400',
    LOW: 'bg-zinc-600',
};

// Same logic as components/email/work-item-row.tsx's own private initials()
// helper — duplicated rather than imported, matching this codebase's
// existing convention of small per-file presentational helpers.
function initials(name: string): string {
    const parts = name.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return '?';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

// Same pattern as components/layout/notification-bell.tsx's own private
// timeAgo() helper — duplicated rather than imported, same reasoning.
function timeAgo(iso: string): string {
    const diffMs = Date.now() - new Date(iso).getTime();
    const mins = Math.floor(diffMs / 60_000);
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins}m ago`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours}h ago`;
    return `${Math.floor(hours / 24)}d ago`;
}

function TicketRow({ ticket }: { ticket: SupportTicketRow }) {
    return (
        <Link
            href={`/email/work-items/${ticket.id}`}
            className="flex items-center gap-3 px-4 py-2.5 border-t border-zinc-800/40 first:border-t-0 hover:bg-zinc-800/30 transition-colors duration-150"
        >
            <span className={cn('w-2 h-2 rounded-full shrink-0', PRIORITY_DOT_CLASS[ticket.priority])} />
            <span className="text-sm text-zinc-200 truncate flex-1">{ticket.subject}</span>
            {ticket.ticketCode && (
                <span className="text-[11px] font-mono text-zinc-500 shrink-0">{ticket.ticketCode}</span>
            )}
            <span className="text-xs text-zinc-600 shrink-0 w-16 text-right">{timeAgo(ticket.lastActivityAt)}</span>
        </Link>
    );
}

function CustomerGroupCard({ group }: { group: SupportCustomerGroup }) {
    const [showResolved, setShowResolved] = useState(false);
    const totalCount = group.openTickets.length + group.resolvedTickets.length;

    return (
        <div className="rounded-xl border border-zinc-800/50 bg-zinc-900/30 overflow-hidden">
            <div className="flex items-center gap-3 px-4 py-3 border-b border-zinc-800/50">
                <div className="w-8 h-8 rounded-full bg-zinc-800 flex items-center justify-center text-[11px] font-bold text-zinc-300 shrink-0">
                    {initials(group.customerName)}
                </div>
                <div className="flex flex-col min-w-0 flex-1">
                    <span className="text-sm font-medium text-zinc-100 truncate">{group.customerName}</span>
                    {group.customerEmail && (
                        <span className="text-xs text-zinc-500 truncate">{group.customerEmail}</span>
                    )}
                </div>
                <span className="text-[11px] font-medium text-zinc-500 bg-zinc-800/60 rounded-full px-2 py-0.5 shrink-0">
                    {totalCount} {totalCount === 1 ? 'case' : 'cases'}
                </span>
            </div>

            {group.openTickets.map((ticket) => (
                <TicketRow key={ticket.id} ticket={ticket} />
            ))}

            {group.openTickets.length === 0 && group.resolvedTickets.length === 0 && (
                <div className="px-4 py-3 text-xs text-zinc-600">No cases.</div>
            )}

            {group.resolvedTickets.length > 0 && (
                <>
                    {showResolved && group.resolvedTickets.map((ticket) => (
                        <TicketRow key={ticket.id} ticket={ticket} />
                    ))}
                    <button
                        onClick={() => setShowResolved((v) => !v)}
                        className="w-full text-left px-4 py-2 text-xs text-zinc-500 hover:text-zinc-300 border-t border-zinc-800/40 transition-colors duration-150"
                    >
                        {showResolved ? 'Hide resolved' : `+ ${group.resolvedTickets.length} resolved`}
                    </button>
                </>
            )}
        </div>
    );
}

type StatusFilter = 'open' | 'all';

export default function SupportPage() {
    const { data, isLoading, isError } = useWorkItems();
    const [search, setSearch] = useState('');
    const [statusFilter, setStatusFilter] = useState<StatusFilter>('open');

    const allGroups = useMemo(() => groupSupportTickets(data?.data ?? []), [data]);

    const visibleGroups = useMemo(() => {
        const query = search.trim().toLowerCase();
        return allGroups.filter((group) => {
            if (statusFilter === 'open' && group.openTickets.length === 0) return false;
            if (!query) return true;
            return (
                group.customerName.toLowerCase().includes(query) ||
                group.customerEmail.toLowerCase().includes(query)
            );
        });
    }, [allGroups, search, statusFilter]);

    return (
        <div className="flex flex-col gap-6">
            <div>
                <h2 className="text-xl font-bold tracking-tight">Support</h2>
                <p className="text-zinc-500 text-sm">
                    Support case workspace, grouped by customer and issue type.
                </p>
            </div>

            <div className="flex items-center gap-2">
                <div className="flex items-center gap-2 flex-1 px-3 py-2 rounded-lg bg-zinc-900/50 border border-zinc-800">
                    <Search size={14} className="text-zinc-600 shrink-0" />
                    <input
                        type="text"
                        placeholder="Search customer name or email…"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        className="bg-transparent text-sm text-zinc-200 placeholder:text-zinc-600 focus:outline-none w-full"
                    />
                </div>
                <div className="flex bg-zinc-900/50 border border-zinc-800 rounded-lg p-0.5">
                    <button
                        onClick={() => setStatusFilter('open')}
                        className={cn(
                            'px-3 py-1.5 rounded-md text-xs font-medium transition-colors duration-150',
                            statusFilter === 'open' ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-500 hover:text-zinc-300'
                        )}
                    >
                        Open
                    </button>
                    <button
                        onClick={() => setStatusFilter('all')}
                        className={cn(
                            'px-3 py-1.5 rounded-md text-xs font-medium transition-colors duration-150',
                            statusFilter === 'all' ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-500 hover:text-zinc-300'
                        )}
                    >
                        All
                    </button>
                </div>
            </div>

            {isLoading ? (
                <div className="text-sm text-zinc-500 py-8 text-center">Loading…</div>
            ) : isError ? (
                <div className="flex flex-col items-center justify-center gap-3 py-24 border border-dashed border-rose-500/20 rounded-2xl text-rose-400/80">
                    <LifeBuoy size={28} />
                    <span className="text-sm">Failed to load Support tickets. Try refreshing the page.</span>
                </div>
            ) : visibleGroups.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-3 py-24 border border-dashed border-zinc-800/50 rounded-2xl text-zinc-600">
                    <LifeBuoy size={28} />
                    <span className="text-sm">
                        {allGroups.length === 0 ? 'No Support tickets yet.' : 'No matching Support tickets.'}
                    </span>
                </div>
            ) : (
                <div className="flex flex-col gap-3">
                    {visibleGroups.map((group) => (
                        <CustomerGroupCard key={group.customerEmail || group.customerName} group={group} />
                    ))}
                </div>
            )}
        </div>
    );
}
```

Note: `key={group.customerEmail || group.customerName}` — safe because `groupSupportTickets` already guarantees at most one group has an empty `customerEmail` (the single "Unknown sender" bucket), so falling back to `customerName` for that one group's key can't collide with a real email-keyed group.

- [ ] **Step 2: Typecheck**

Run: `npx tsc --noEmit` — expect clean.

- [ ] **Step 3: Commit**

```bash
git add "app/(dashboard)/support/page.tsx"
git commit -m "feat(support): build the Support workspace page — customer-grouped ticket list"
```

---

### Task 3: Manual verification

**Files:** none — verification only.

- [ ] **Step 1: Full regression**

Run: `npx tsc --noEmit` — expect clean.
Run: `find . -name "*.test.ts" -not -path "*/node_modules/*" | xargs node --test 2>&1 | tail -20` — expect 160 passing, 0 failing.
Run: `npx eslint lib/support-workspace.ts "app/(dashboard)/support/page.tsx"` — expect clean.

- [ ] **Step 2: Manual browser verification**

With the dev server running, log in and navigate to `/support`:

1. Confirm the page no longer shows "This workspace hasn't been built yet" — it shows customer-grouped Support tickets.
2. Confirm every ticket shown has `category === 'SUPPORT'` — spot-check a couple of ticket IDs against the database directly, or cross-reference against the Email inbox's own category display for the same tickets.
3. Confirm a customer with multiple Support tickets shows as one group card with a correct count badge, not one card per ticket.
4. Type into the search box — confirm it filters groups by customer name/email live, with no page reload.
5. Toggle "Open" / "All" — confirm groups whose only tickets are resolved/closed appear only under "All".
6. If any group has resolved tickets, click "+N resolved" — confirm it expands to show them, and the toggle label changes to "Hide resolved".
7. Click a ticket row — confirm it navigates to the existing `/email/work-items/[id]` detail page and shows the real ticket.
8. Resize to a narrow viewport (mobile-ish) — confirm the toolbar and cards don't overflow horizontally.

- [ ] **Step 3: Report results**

No commit for this task — verification only.
