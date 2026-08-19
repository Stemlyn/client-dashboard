import Link from 'next/link';
import { AlertTriangle, MessageCircle } from 'lucide-react';
import { cn } from '@/components/ui/dashboard-components';
import { PriorityBadge } from './priority-badge';
import { WorkItemStatusBadge } from './work-item-status-badge';
import { SlaBar } from './sla-bar';
import type { WorkItemSummary } from '@/types/work-item';

const TYPE_LABEL: Record<WorkItemSummary['type'], string> = {
    LEAD: 'Lead',
    SUPPORT: 'Support',
    COMPLAINT: 'Complaint',
};

function initials(name: string): string {
    const parts = name.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return '?';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

interface RowSignal {
    text: string;
    tone: 'risk' | 'action' | 'escalated' | 'ai';
}

/** Priority order: At Risk > Next Action > Escalation > AI Signal — matches
 *  the design doc exactly. Only one line is ever shown, to avoid clutter. */
function pickRowSignal(item: WorkItemSummary): RowSignal | null {
    if (item.atRisk && item.nextAction) {
        return { text: item.nextAction.label, tone: 'risk' };
    }
    if (item.nextAction) {
        return { text: item.nextAction.label, tone: 'action' };
    }
    if (item.escalationState === 'ESCALATED') {
        return { text: 'Escalated', tone: 'escalated' };
    }
    if (item.aiSignal) {
        return { text: `${item.aiSignal.label} · ${item.aiSignal.detail}`, tone: 'ai' };
    }
    return null;
}

const SIGNAL_TONE_CLASS: Record<RowSignal['tone'], string> = {
    risk: 'text-amber-500',
    action: 'text-sky-400',
    escalated: 'text-rose-500',
    ai: 'text-emerald-500',
};

/** Visual content only — no navigation/selection behavior of its own. */
export function WorkItemRowContent({ item }: { item: WorkItemSummary }) {
    const rowSignal = pickRowSignal(item);
    return (
        <div
            className={cn(
                'flex items-center gap-4 px-4 py-3.5 rounded-xl border transition-colors duration-150 active:scale-[0.99]',
                item.escalated
                    ? 'border-rose-500/30 bg-rose-500/5 hover:bg-rose-500/10'
                    : 'border-zinc-800/50 bg-zinc-900/30 hover:bg-zinc-900/60'
            )}
        >
            <div className="relative shrink-0">
                <div
                    className={cn(
                        'w-9 h-9 rounded-full flex items-center justify-center text-[11px] font-bold',
                        item.status === 'UNOPENED' ? 'bg-zinc-700/60 text-zinc-100' : 'bg-zinc-800 text-zinc-400'
                    )}
                >
                    {initials(item.customerName)}
                </div>
                {item.channel === 'WHATSAPP' && (
                    <div
                        className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-zinc-950 flex items-center justify-center ring-1 ring-zinc-950"
                        title="WhatsApp"
                    >
                        <MessageCircle size={10} className="text-emerald-500 fill-emerald-500/20" />
                    </div>
                )}
            </div>

            <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                <div className="flex items-center gap-2 min-w-0">
                    <span className={cn('text-sm truncate', item.status === 'UNOPENED' ? 'font-bold text-zinc-50' : 'font-medium text-zinc-300')}>
                        {item.customerName}
                    </span>
                    {item.escalated && <AlertTriangle size={13} className="text-rose-500 shrink-0" />}
                    <PriorityBadge priority={item.priority} />
                </div>
                <span className="text-sm text-zinc-400 truncate">{item.subject}</span>
                <div className="flex items-center gap-1.5 text-xs text-zinc-600 truncate">
                    {item.ticketCode && (
                        <>
                            <span className={cn('shrink-0 font-mono', item.category ? 'text-zinc-500' : 'text-amber-600')}>
                                {item.ticketCode}
                            </span>
                            <span className="shrink-0">·</span>
                        </>
                    )}
                    <span className="shrink-0">{TYPE_LABEL[item.type]}</span>
                    <span className="shrink-0">·</span>
                    <span className="truncate">{item.assigneeName ? item.assigneeName : 'Unassigned'}</span>
                </div>
                {rowSignal && (
                    <span className={cn('text-[11px] font-medium truncate', SIGNAL_TONE_CLASS[rowSignal.tone])}>
                        {rowSignal.text}
                    </span>
                )}
            </div>

            <div className="flex flex-col items-end gap-2 shrink-0">
                <WorkItemStatusBadge status={item.status} />
                <div className="w-24">
                    <SlaBar sla={item.sla} compact />
                </div>
            </div>
        </div>
    );
}

/** Navigable row — for lists that should go straight to the detail page. */
export function WorkItemRow({ item }: { item: WorkItemSummary }) {
    return (
        <Link href={`/email/work-items/${item.id}`} className="block">
            <WorkItemRowContent item={item} />
        </Link>
    );
}
