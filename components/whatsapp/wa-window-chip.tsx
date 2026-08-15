import { cn } from '@/components/ui/dashboard-components';

function formatDuration(minutes: number): string {
    if (minutes < 60) return `${minutes}m`;
    const hours = Math.floor(minutes / 60);
    const mins = minutes % 60;
    return mins === 0 ? `${hours}h` : `${hours}h ${mins}m`;
}

const SOON_THRESHOLD_MINUTES = 120;

/**
 * WhatsApp-only 24h reply-window status — email has no equivalent, so
 * callers pass the WorkItemSummary/Detail fields straight through and this
 * renders nothing when they're null (i.e. the item isn't WhatsApp).
 *
 * Like SlaBar, this is a static snapshot, not a live countdown —
 * windowRemainingMinutes is computed server-side (see toWorkItemSummary)
 * so render stays pure; it goes stale between polls the same way SLA
 * remaining-time already does in this app.
 */
export function WaWindowChip({
    withinWindow,
    windowRemainingMinutes,
    className,
}: {
    withinWindow?: boolean | null;
    windowRemainingMinutes?: number | null;
    className?: string;
}) {
    if (withinWindow == null || windowRemainingMinutes == null) return null;

    if (!withinWindow) {
        return (
            <span className={cn('inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-500', className)}>
                <span className="w-1 h-1 rounded-full bg-current shrink-0" />
                Window closed
            </span>
        );
    }

    const soon = windowRemainingMinutes <= SOON_THRESHOLD_MINUTES;

    return (
        <span
            className={cn(
                'inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded',
                soon ? 'bg-amber-500/10 text-amber-500' : 'bg-whatsapp/10 text-whatsapp',
                className
            )}
        >
            <span className="w-1 h-1 rounded-full bg-current shrink-0" />
            {soon ? `Closes in ${formatDuration(windowRemainingMinutes)}` : `${formatDuration(windowRemainingMinutes)} left`}
        </span>
    );
}
