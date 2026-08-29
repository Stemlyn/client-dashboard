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
    MEDIUM: 'bg-zinc-500',
    LOW: 'bg-zinc-800',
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
                        {allGroups.length === 0
                            ? 'No Support tickets yet.'
                            : search.trim()
                                ? 'No matching Support tickets.'
                                : 'No open Support tickets.'}
                    </span>
                    {allGroups.length > 0 && !search.trim() && statusFilter === 'open' && (
                        <button
                            onClick={() => setStatusFilter('all')}
                            className="text-xs text-zinc-400 hover:text-zinc-200 underline underline-offset-2 transition-colors duration-150"
                        >
                            Switch to All to see resolved cases
                        </button>
                    )}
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
