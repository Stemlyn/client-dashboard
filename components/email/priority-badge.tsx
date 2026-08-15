import { cn } from '@/components/ui/dashboard-components';
import type { Priority } from '@/types/work-item';

const STYLES: Record<Priority, string> = {
    CRITICAL: 'text-rose-500 bg-rose-500/10 border-rose-500/20',
    HIGH: 'text-amber-500 bg-amber-500/10 border-amber-500/20',
    MEDIUM: 'text-zinc-300 bg-zinc-500/10 border-zinc-500/20',
    LOW: 'text-zinc-500 bg-zinc-800/50 border-zinc-800',
};

export function PriorityBadge({ priority }: { priority: Priority }) {
    return (
        <span
            className={cn(
                'px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider border',
                STYLES[priority]
            )}
        >
            {priority}
        </span>
    );
}
