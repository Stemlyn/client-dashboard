import { cn } from '@/components/ui/dashboard-components';
import type { SlaInstance } from '@/types/work-item';

function formatDuration(minutes: number): string {
    if (minutes < 60) return `${minutes}m`;
    const hours = Math.floor(minutes / 60);
    const mins = minutes % 60;
    return mins === 0 ? `${hours}h` : `${hours}h ${mins}m`;
}

// "SLA" (Service Level Agreement) is jargon on its own — every state below
// pairs the badge with a plain-language sentence so it's legible without
// already knowing the acronym.
const METRIC_PLAIN: Record<SlaInstance['metric'], string> = {
    ACKNOWLEDGEMENT: 'time to acknowledge',
    FIRST_RESPONSE: 'time to first reply',
    RESOLUTION: 'time to resolve',
};

/**
 * Static SLA visualization — deliberately not a live countdown. The
 * remaining/overdue values are a snapshot as of the data's timestamp, not a
 * ticking timer, since no backend clock is connected yet.
 */
export function SlaBar({ sla, compact = false }: { sla: SlaInstance; compact?: boolean }) {
    if (sla.status === 'BREACHED') {
        return (
            <div className="flex flex-col gap-1">
                <div className="flex items-center gap-1.5 text-rose-500 text-xs font-bold uppercase tracking-wide">
                    Deadline missed
                </div>
                {!compact && (
                    <div className="text-[11px] text-rose-400/80">
                        {sla.overdueMinutes != null
                            ? `${formatDuration(sla.overdueMinutes)} past the ${METRIC_PLAIN[sla.metric]} deadline`
                            : `Past the ${METRIC_PLAIN[sla.metric]} deadline`}
                    </div>
                )}
                <div className="w-full h-1.5 rounded-full bg-rose-500/20 overflow-hidden">
                    <div className="h-full w-full bg-rose-500" />
                </div>
            </div>
        );
    }

    if (sla.status === 'MET') {
        return (
            <div className="flex flex-col gap-1">
                <div className="text-emerald-500 text-xs font-bold uppercase tracking-wide">On time</div>
                {!compact && <div className="text-[11px] text-zinc-500">{sla.label} — met</div>}
            </div>
        );
    }

    if (sla.status === 'PAUSED') {
        return (
            <div className="flex flex-col gap-1">
                <div className="text-zinc-400 text-xs font-bold uppercase tracking-wide">Paused</div>
                {!compact && <div className="text-[11px] text-zinc-500">{sla.label} — clock paused</div>}
            </div>
        );
    }

    const atRisk = sla.percentElapsed >= 80;

    return (
        <div className="flex flex-col gap-1">
            {!compact && (
                <div className="text-[11px] text-zinc-500">
                    {sla.label} <span className="text-zinc-600">({METRIC_PLAIN[sla.metric]})</span>
                </div>
            )}
            <div className={cn('text-xs font-bold', atRisk ? 'text-amber-500' : 'text-zinc-300')}>
                {sla.remainingMinutes != null ? `${formatDuration(sla.remainingMinutes)} left` : '—'}
            </div>
            <div className="w-full h-1.5 rounded-full bg-zinc-800 overflow-hidden">
                <div
                    className={cn('h-full rounded-full', atRisk ? 'bg-amber-500' : 'bg-zinc-500')}
                    style={{ width: `${Math.min(sla.percentElapsed, 100)}%` }}
                />
            </div>
        </div>
    );
}
