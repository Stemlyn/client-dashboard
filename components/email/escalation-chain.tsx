import { CheckCircle2, Circle, XCircle, CircleDot } from 'lucide-react';
import { cn } from '@/components/ui/dashboard-components';
import type { EscalationChainData, EscalationStepState } from '@/types/work-item';

// ACTIVE means "this is where things currently stand" — the current owner,
// or a level that's been notified. That's not inherently alarming, so it
// gets a neutral filled dot (●), not the same rose used for an actual
// breach (✕). Rose is reserved for BREACHED so it stays meaningful.
const ICONS: Record<EscalationStepState, React.ElementType> = {
    DONE: CheckCircle2,
    ACTIVE: CircleDot,
    PENDING: Circle,
    BREACHED: XCircle,
};

const COLORS: Record<EscalationStepState, string> = {
    DONE: 'text-emerald-500',
    ACTIVE: 'text-amber-500',
    PENDING: 'text-zinc-600',
    BREACHED: 'text-rose-500',
};

/**
 * Visual escalation ladder. WHO currently owns the item, WHO has been
 * notified, WHO is next, and WHEN escalation occurs should all be readable
 * at a glance — no need to open a settings page to understand the chain.
 */
export function EscalationChain({ data }: { data: EscalationChainData }) {
    return (
        <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-3">
                {data.steps.map((step) => {
                    const Icon = ICONS[step.state];
                    return (
                        <div key={step.order} className="flex items-start gap-3">
                            <Icon size={16} className={cn('mt-0.5 shrink-0', COLORS[step.state])} />
                            <div className="flex flex-col">
                                <span
                                    className={cn(
                                        'text-sm font-medium',
                                        step.state === 'PENDING' ? 'text-zinc-500' : 'text-zinc-200'
                                    )}
                                >
                                    {step.role}
                                </span>
                                {step.note && (
                                    <span
                                        className={cn(
                                            'text-xs',
                                            step.state === 'BREACHED'
                                                ? 'text-rose-400'
                                                : step.state === 'ACTIVE'
                                                    ? 'text-amber-400'
                                                    : 'text-zinc-500'
                                        )}
                                    >
                                        {step.note}
                                    </span>
                                )}
                            </div>
                        </div>
                    );
                })}
            </div>

            {data.nextEscalation && (
                <div className="pt-3 border-t border-zinc-800 text-xs text-zinc-500">
                    Escalates to <span className="text-zinc-300 font-medium">{data.nextEscalation.role}</span> in{' '}
                    <span className="text-amber-500 font-medium">{data.nextEscalation.inMinutes}m</span>
                </div>
            )}
        </div>
    );
}
