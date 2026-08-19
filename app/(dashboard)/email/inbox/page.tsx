"use client";

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
    Inbox as InboxIcon, Pencil, LayoutGrid, User, UserX, CircleDot,
    Clock, ShieldAlert, Flame, ArrowUp, Minus, ArrowDown, AlertTriangle, Search, Timer,
} from 'lucide-react';
import { cn } from '@/components/ui/dashboard-components';
import { WorkItemRow } from '@/components/email/work-item-row';
import { NewMessageModal } from '@/components/email/new-message-modal';
import { useWorkItems } from '@/hooks/useWorkItems';
import type { WorkItemSummary } from '@/types/work-item';

type QuickFilter =
    | 'needs_attention' | 'all' | 'my_work' | 'unassigned' | 'unopened'
    | 'at_risk' | 'sla_at_risk' | 'sla_breached' | 'escalated'
    | 'critical' | 'high' | 'medium' | 'low';

interface FilterGroup {
    label: string;
    items: { key: QuickFilter; label: string; icon: React.ElementType }[];
}

const FILTER_GROUPS: FilterGroup[] = [
    {
        label: 'Queue',
        items: [
            { key: 'needs_attention', label: 'Needs Attention', icon: AlertTriangle },
            { key: 'all', label: 'All conversations', icon: LayoutGrid },
            { key: 'my_work', label: 'Assigned to me', icon: User },
            { key: 'unassigned', label: 'Unassigned', icon: UserX },
            { key: 'unopened', label: 'Not opened yet', icon: CircleDot },
            { key: 'at_risk', label: 'At Risk', icon: Timer },
        ],
    },
    {
        label: 'Response deadline',
        items: [
            { key: 'sla_at_risk', label: 'Due soon', icon: Clock },
            { key: 'sla_breached', label: 'Deadline missed', icon: ShieldAlert },
            { key: 'escalated', label: 'Escalated', icon: AlertTriangle },
        ],
    },
    {
        label: 'Priority',
        items: [
            { key: 'critical', label: 'Critical', icon: Flame },
            { key: 'high', label: 'High', icon: ArrowUp },
            { key: 'medium', label: 'Medium', icon: Minus },
            { key: 'low', label: 'Low', icon: ArrowDown },
        ],
    },
];

// Demo-only stand-in for "the current user" — no real per-user session yet.
const CURRENT_USER_NAME = 'Development User';

function matchesFilter(item: WorkItemSummary, filter: QuickFilter): boolean {
    switch (filter) {
        case 'needs_attention': return item.needsAttention;
        case 'all': return true;
        case 'my_work': return item.assigneeName === CURRENT_USER_NAME;
        case 'unassigned': return item.assigneeName === null;
        case 'unopened': return item.status === 'UNOPENED';
        case 'at_risk': return item.atRisk;
        case 'sla_at_risk': return item.sla.status === 'RUNNING' && item.sla.percentElapsed >= 80;
        case 'sla_breached': return item.sla.status === 'BREACHED';
        case 'escalated': return item.escalated;
        case 'critical': return item.priority === 'CRITICAL';
        case 'high': return item.priority === 'HIGH';
        case 'medium': return item.priority === 'MEDIUM';
        case 'low': return item.priority === 'LOW';
    }
}

/**
 * A pure chat list — like WhatsApp's left pane. Opening a conversation
 * navigates to its own full-screen view (/email/work-items/[id]) instead of
 * showing an inline preview panel here; there's no split-view mode anymore.
 */
export default function InboxPage() {
    const router = useRouter();
    const [activeFilter, setActiveFilter] = useState<QuickFilter>('needs_attention');
    const [typeFilter, setTypeFilter] = useState<string>('all');
    const [composeOpen, setComposeOpen] = useState(false);
    const [ticketQuery, setTicketQuery] = useState('');
    const [ticketSearching, setTicketSearching] = useState(false);
    const [ticketError, setTicketError] = useState<string | null>(null);

    const { data, isLoading, refetch: refetchList } = useWorkItems();

    async function handleTicketSearch(e: React.FormEvent) {
        e.preventDefault();
        if (!ticketQuery.trim()) return;
        setTicketSearching(true);
        setTicketError(null);
        try {
            const res = await fetch(`/api/work-items/by-ticket/${encodeURIComponent(ticketQuery.trim())}`);
            const body = await res.json();
            if (!res.ok) {
                setTicketError(body.error || 'Ticket not found');
                return;
            }
            setTicketQuery('');
            router.push(`/email/work-items/${body.data.id}`);
        } catch {
            setTicketError('Search failed — try again');
        } finally {
            setTicketSearching(false);
        }
    }

    const items: WorkItemSummary[] = data?.data ?? [];

    const baseItems = useMemo(() => {
        return items.filter((item) => {
            // Email's own inbox — WhatsApp has its own separate inbox at
            // /whatsapp/inbox now, so a WhatsApp ticket shouldn't also show
            // up here.
            if (item.channel !== 'EMAIL') return false;
            // Mail you composed isn't something a customer sent you — it
            // never belongs in the "needs my response" queue. It lives in
            // Drafts (while unsent) and Sent (once it goes out).
            if (item.isCompose) return false;
            return true;
        });
    }, [items]);

    const filtered = useMemo(() => {
        return baseItems.filter((item) => {
            if (!matchesFilter(item, activeFilter)) return false;
            if (typeFilter !== 'all' && item.type !== typeFilter) return false;
            return true;
        });
    }, [baseItems, activeFilter, typeFilter]);

    const needsAttentionCount = useMemo(() => baseItems.filter((i) => i.needsAttention).length, [baseItems]);
    const atRiskCount = useMemo(() => baseItems.filter((i) => i.atRisk).length, [baseItems]);
    const escalatingCount = useMemo(() => baseItems.filter((i) => i.escalated).length, [baseItems]);

    return (
        <div className="flex flex-col gap-4 sm:gap-6 h-full">
            <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                    <h2 className="text-xl sm:text-2xl font-bold tracking-tight">Email</h2>
                    <p className="text-zinc-500 text-sm sm:text-base">
                        {needsAttentionCount} conversation{needsAttentionCount === 1 ? '' : 's'} need{needsAttentionCount === 1 ? 's' : ''} attention.
                    </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                    <form onSubmit={handleTicketSearch} className="relative hidden sm:block">
                        <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-600" />
                        <input
                            value={ticketQuery}
                            onChange={(e) => { setTicketQuery(e.target.value); setTicketError(null); }}
                            placeholder="Jump to ticket #"
                            disabled={ticketSearching}
                            className="w-36 lg:w-44 pl-8 pr-2 py-2 rounded-xl bg-zinc-900/50 border border-zinc-800 text-sm text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 disabled:opacity-60"
                        />
                        {ticketError && (
                            <span className="absolute top-full mt-1 left-0 whitespace-nowrap text-[11px] text-rose-500">
                                {ticketError}
                            </span>
                        )}
                    </form>
                    <button
                        onClick={() => setComposeOpen(true)}
                        className="flex items-center gap-2 px-3 sm:px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 active:scale-[0.97] text-black font-bold text-sm transition-colors duration-150 shrink-0"
                    >
                        <Pencil size={15} /> <span className="hidden sm:inline">Compose</span>
                    </button>
                </div>
            </div>

            <NewMessageModal
                open={composeOpen}
                onClose={() => setComposeOpen(false)}
                onCreated={(workItemId) => router.push(`/email/work-items/${workItemId}`)}
                onSent={refetchList}
            />

            {/* Filters — a horizontally-scrolling chip row below md (a full
                vertical filter list would push the conversation list off
                the first screen on a phone), the grouped sidebar at md+. */}
            <div className="md:hidden -mx-4 sm:-mx-6 px-4 sm:px-6 flex gap-2 overflow-x-auto pb-1">
                {FILTER_GROUPS.flatMap((g) => g.items).map((f) => (
                    <button
                        key={f.key}
                        onClick={() => setActiveFilter(f.key)}
                        className={cn(
                            'flex items-center gap-1.5 text-left px-3 py-1.5 rounded-lg text-xs whitespace-nowrap shrink-0 transition-colors duration-150 active:scale-[0.97]',
                            activeFilter === f.key
                                ? 'bg-zinc-50 text-zinc-950 font-medium'
                                : 'text-zinc-400 bg-zinc-900/50 border border-zinc-800/50'
                        )}
                    >
                        <f.icon size={12} className="shrink-0" />
                        {f.label}
                    </button>
                ))}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
                <button
                    onClick={() => setActiveFilter('needs_attention')}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900/50 border border-zinc-800/50 text-zinc-300 hover:bg-zinc-900 hover:border-zinc-700 active:scale-[0.98] transition-colors duration-150"
                >
                    <span className="font-bold text-zinc-50">{needsAttentionCount}</span> Need Attention
                </button>
                <button
                    onClick={() => setActiveFilter('at_risk')}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900/50 border border-zinc-800/50 text-zinc-300 hover:bg-zinc-900 hover:border-zinc-700 active:scale-[0.98] transition-colors duration-150"
                >
                    <span className="font-bold text-amber-500">{atRiskCount}</span> At Risk
                </button>
                <button
                    onClick={() => setActiveFilter('escalated')}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900/50 border border-zinc-800/50 text-zinc-300 hover:bg-zinc-900 hover:border-zinc-700 active:scale-[0.98] transition-colors duration-150"
                >
                    <span className="font-bold text-rose-500">{escalatingCount}</span> Escalating
                </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-[220px_1fr] gap-4 lg:gap-6 items-start">
                {/* LEFT: Filters, grouped so "where do I go" has an answer — hidden below md in favor of the chip row above */}
                <div className="hidden md:flex flex-col gap-5">
                    {FILTER_GROUPS.map((group) => (
                        <div key={group.label} className="flex flex-col gap-1">
                            <span className="text-[10px] font-bold uppercase tracking-widest text-zinc-600 px-3 pb-1">
                                {group.label}
                            </span>
                            {group.items.map((f) => (
                                <button
                                    key={f.key}
                                    onClick={() => setActiveFilter(f.key)}
                                    className={cn(
                                        'flex items-center gap-2.5 text-left px-3 py-1.5 rounded-lg text-sm transition-colors duration-150 active:scale-[0.97]',
                                        activeFilter === f.key
                                            ? 'bg-zinc-50 text-zinc-950 font-medium'
                                            : 'text-zinc-400 hover:text-zinc-50 hover:bg-zinc-800/50'
                                    )}
                                >
                                    <f.icon size={14} className="shrink-0" />
                                    {f.label}
                                </button>
                            ))}
                        </div>
                    ))}

                    <div className="pt-4 border-t border-zinc-800/50 flex flex-col gap-2">
                        <span className="text-[10px] font-bold uppercase tracking-widest text-zinc-600 px-3">Type</span>
                        <select
                            value={typeFilter}
                            onChange={(e) => setTypeFilter(e.target.value)}
                            className="mx-3 bg-zinc-900/50 border border-zinc-800 rounded-lg px-2 py-1.5 text-sm text-zinc-300 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                        >
                            <option value="all">All types</option>
                            <option value="LEAD">Lead</option>
                            <option value="SUPPORT">Support</option>
                            <option value="COMPLAINT">Complaint</option>
                        </select>
                    </div>
                </div>

                {/* RIGHT: Chat list — tapping a conversation opens it full-screen */}
                <div className="flex flex-col gap-2 min-w-0">
                    {isLoading ? (
                        <div className="text-sm text-zinc-500 py-20 text-center">Loading…</div>
                    ) : filtered.length === 0 ? (
                        <div className="flex flex-col items-center justify-center gap-3 py-20 text-zinc-500 border border-zinc-800/50 rounded-xl">
                            <InboxIcon size={28} />
                            <span className="text-sm">No work items match this filter.</span>
                        </div>
                    ) : (
                        filtered.map((item) => <WorkItemRow key={item.id} item={item} />)
                    )}
                </div>
            </div>
        </div>
    );
}
