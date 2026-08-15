import { cn } from '@/components/ui/dashboard-components';
import type { WorkItemStatus } from '@/types/work-item';

const STYLES: Record<WorkItemStatus, string> = {
    UNOPENED: 'text-zinc-300 bg-zinc-700/50 border-zinc-600',
    OPENED: 'text-zinc-400 bg-zinc-800 border-zinc-700',
    ACKNOWLEDGED: 'text-slate-300 bg-slate-500/10 border-slate-500/20',
    RESPONDED: 'text-blue-300 bg-blue-500/10 border-blue-500/20',
    RESOLVED: 'text-emerald-500 bg-emerald-500/10 border-emerald-500/20',
    CLOSED: 'text-zinc-500 bg-zinc-900 border-zinc-800',
};

// Accountability meaning of each state — shown as a tooltip and used in the
// Work Item detail panel. Deliberately NOT collapsed into "read/unread".
export const WORK_ITEM_STATUS_MEANING: Record<WorkItemStatus, string> = {
    UNOPENED: 'Nobody has looked at this.',
    OPENED: 'Someone has viewed this, but not taken responsibility yet.',
    ACKNOWLEDGED: 'Someone has taken responsibility.',
    RESPONDED: 'The customer has received a response.',
    RESOLVED: 'The issue has been resolved.',
    CLOSED: 'This item is closed.',
};

export function WorkItemStatusBadge({ status }: { status: WorkItemStatus }) {
    return (
        <span
            title={WORK_ITEM_STATUS_MEANING[status]}
            className={cn(
                'px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider border',
                STYLES[status]
            )}
        >
            {status.replace('_', ' ')}
        </span>
    );
}
