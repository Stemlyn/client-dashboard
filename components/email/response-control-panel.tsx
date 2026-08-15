import { ShieldAlert, CheckCircle2 } from 'lucide-react';
import { cn } from '@/components/ui/dashboard-components';
import { PriorityBadge } from './priority-badge';
import { SlaBar } from './sla-bar';
import { SlaOverrideControl } from './sla-override-control';
import type { WorkItemDetail } from '@/types/work-item';

/**
 * STEMLYN's differentiator over a plain inbox: the operational context
 * (ownership, urgency, SLA, response state) stays visible right alongside
 * the email, not buried in a separate tab.
 */
export function ResponseControlPanel({ item, onUpdated }: { item: WorkItemDetail; onUpdated: () => void }) {
    const responseRequired = item.status !== 'RESOLVED' && item.status !== 'CLOSED' && !item.responseSentAt;

    return (
        <div className="p-4 rounded-xl border border-zinc-800/50 bg-zinc-900/30 flex flex-col gap-3">
            <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-widest text-zinc-600 flex items-center gap-1.5">
                    <ShieldAlert size={12} /> Response Control
                </span>
                <PriorityBadge priority={item.priority} />
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="flex flex-col gap-0.5">
                    <span className="text-zinc-600">Assigned</span>
                    <span className="text-zinc-300 font-medium">{item.assigneeName ?? 'Unassigned'}</span>
                </div>
                <div className="flex flex-col gap-0.5">
                    <span className="text-zinc-600">Department</span>
                    <span className="text-zinc-300 font-medium">{item.department}</span>
                </div>
                <div className="flex flex-col gap-0.5 col-span-2">
                    <span className="text-zinc-600">Response required</span>
                    <span className={cn('font-bold', responseRequired ? 'text-amber-500' : 'text-emerald-500')}>
                        {responseRequired ? 'YES' : 'NO'}
                    </span>
                </div>
            </div>

            <div className="pt-2 border-t border-zinc-800/50 flex flex-col gap-2">
                <SlaBar sla={item.sla} />
                <SlaOverrideControl workItemId={item.id} sla={item.sla} onUpdated={onUpdated} />
            </div>

            {item.responseSentAt && item.firstResponseMinutes != null && (
                <div className="pt-2 border-t border-zinc-800/50 flex items-center gap-2 text-xs">
                    <CheckCircle2 size={14} className="text-emerald-500 shrink-0" />
                    <div className="flex flex-col">
                        <span className="text-emerald-500 font-bold">Response sent</span>
                        <span className="text-zinc-500">
                            {item.firstResponseMinutes}m after receipt · SLA {item.sla.status === 'BREACHED' ? 'breached since' : item.sla.status}
                        </span>
                    </div>
                </div>
            )}
        </div>
    );
}
