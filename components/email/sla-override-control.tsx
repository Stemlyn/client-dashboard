"use client";

import { useState } from 'react';
import { ShieldCheck, X } from 'lucide-react';
import { cn } from '@/components/ui/dashboard-components';
import type { SlaInstance } from '@/types/work-item';

const STATUS_OPTIONS: { value: 'MET' | 'BREACHED' | 'PAUSED'; label: string }[] = [
    { value: 'MET', label: 'Met' },
    { value: 'BREACHED', label: 'Breached' },
    { value: 'PAUSED', label: 'Paused' },
];

/**
 * Lets an agent manually qualify a ticket's SLA outcome instead of relying
 * on the automatic deadline computation — every override is required to
 * carry a reason and is recorded with who/when (see
 * app/api/work-items/[id]/sla-override/route.ts).
 */
export function SlaOverrideControl({
    workItemId,
    sla,
    onUpdated,
}: {
    workItemId: string;
    sla: SlaInstance;
    onUpdated: () => void;
}) {
    const [open, setOpen] = useState(false);
    const [status, setStatus] = useState<'MET' | 'BREACHED' | 'PAUSED'>('MET');
    const [reason, setReason] = useState('');
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);

    async function submit() {
        if (!reason.trim()) {
            setError('A reason is required.');
            return;
        }
        setSubmitting(true);
        setError(null);
        try {
            const res = await fetch(`/api/work-items/${workItemId}/sla-override`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ status, reason: reason.trim() }),
            });
            if (!res.ok) {
                const body = await res.json().catch(() => ({}));
                throw new Error(body.error || 'Failed to override SLA');
            }
            setOpen(false);
            setReason('');
            onUpdated();
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to override SLA');
        } finally {
            setSubmitting(false);
        }
    }

    async function clearOverride() {
        setSubmitting(true);
        setError(null);
        try {
            const res = await fetch(`/api/work-items/${workItemId}/sla-override`, { method: 'DELETE' });
            if (!res.ok) {
                const body = await res.json().catch(() => ({}));
                throw new Error(body.error || 'Failed to clear override');
            }
            onUpdated();
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to clear override');
        } finally {
            setSubmitting(false);
        }
    }

    if (sla.isOverridden) {
        return (
            <div className="flex flex-col gap-2 p-3 rounded-lg border border-amber-500/20 bg-amber-500/5">
                <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold uppercase tracking-wide text-amber-500 flex items-center gap-1.5">
                        <ShieldCheck size={12} /> Manually overridden
                    </span>
                    <button
                        onClick={clearOverride}
                        disabled={submitting}
                        className="text-[11px] text-zinc-500 hover:text-zinc-200 disabled:opacity-50"
                    >
                        Clear
                    </button>
                </div>
                {sla.overrideReason && <p className="text-xs text-zinc-400">{sla.overrideReason}</p>}
                {sla.overriddenBy && <p className="text-[11px] text-zinc-600">by {sla.overriddenBy}</p>}
                {error && <p className="text-[11px] text-rose-500">{error}</p>}
            </div>
        );
    }

    if (!open) {
        return (
            <button
                onClick={() => setOpen(true)}
                className="text-[11px] font-medium text-zinc-500 hover:text-zinc-200 underline decoration-dotted underline-offset-2 self-start"
            >
                Manually qualify SLA
            </button>
        );
    }

    return (
        <div className="flex flex-col gap-2 p-3 rounded-lg border border-zinc-800/50 bg-zinc-900/40">
            <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wide text-zinc-400">Override SLA outcome</span>
                <button onClick={() => setOpen(false)} className="text-zinc-600 hover:text-zinc-300">
                    <X size={14} />
                </button>
            </div>
            <div className="flex gap-1.5">
                {STATUS_OPTIONS.map((opt) => (
                    <button
                        key={opt.value}
                        onClick={() => setStatus(opt.value)}
                        className={cn(
                            'px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors',
                            status === opt.value
                                ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-400'
                                : 'border-zinc-800 text-zinc-500 hover:text-zinc-300'
                        )}
                    >
                        {opt.label}
                    </button>
                ))}
            </div>
            <textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Why is this being set manually? (required)"
                rows={2}
                className="w-full px-2.5 py-2 rounded-md bg-zinc-950 border border-zinc-800 text-xs text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:border-zinc-600 resize-none"
            />
            {error && <p className="text-[11px] text-rose-500">{error}</p>}
            <button
                onClick={submit}
                disabled={submitting}
                className="self-end px-3 py-1.5 rounded-md bg-emerald-500 text-emerald-950 text-[11px] font-bold hover:bg-emerald-400 disabled:opacity-50 transition-colors"
            >
                {submitting ? 'Saving…' : 'Apply override'}
            </button>
        </div>
    );
}
