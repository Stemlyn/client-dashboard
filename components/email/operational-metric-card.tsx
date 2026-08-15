import { cn } from '@/components/ui/dashboard-components';

type Accent = 'neutral' | 'warning' | 'danger';

/**
 * Like MetricCard, but the value itself takes an accent color when the
 * count is operationally significant (e.g. any SLA breach at all should be
 * visually loud) rather than a small trend badge — per the "attention
 * before information density" principle: the number itself should demand
 * attention, not just annotate it.
 */
export function OperationalMetricCard({
    label,
    value,
    accent = 'neutral',
}: {
    label: string;
    value: number;
    accent?: Accent;
}) {
    const isSignificant = value > 0 && accent !== 'neutral';

    return (
        <div
            className={cn(
                'p-5 rounded-xl border flex flex-col gap-2 transition-all',
                isSignificant && accent === 'danger'
                    ? 'bg-rose-500/5 border-rose-500/30'
                    : isSignificant && accent === 'warning'
                        ? 'bg-amber-500/5 border-amber-500/30'
                        : 'bg-zinc-900/30 border-zinc-800/50'
            )}
        >
            <span className="text-[11px] font-bold uppercase tracking-widest text-zinc-500">{label}</span>
            <span
                className={cn(
                    'text-3xl font-bold tracking-tight',
                    isSignificant && accent === 'danger'
                        ? 'text-rose-500'
                        : isSignificant && accent === 'warning'
                            ? 'text-amber-500'
                            : 'text-zinc-50'
                )}
            >
                {value}
            </span>
        </div>
    );
}
