"use client";

import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { OperationalMetricCard } from '@/components/email/operational-metric-card';
import { WorkItemRow } from '@/components/email/work-item-row';
import { useWorkItems } from '@/hooks/useWorkItems';
import { computeControlCenterMetrics } from '@/lib/work-item-metrics';
import type { WorkItemSummary } from '@/types/work-item';

export default function EmailControlCenterPage() {
    const { data, isLoading } = useWorkItems();
    const items: WorkItemSummary[] = data?.data ?? [];
    const metrics = computeControlCenterMetrics(items);
    const needsAttention = items
        .filter((i) => i.escalated || i.sla.status === 'BREACHED' || i.priority === 'CRITICAL')
        .slice(0, 3);

    return (
        <div className="flex flex-col gap-8">
            <div>
                <h2 className="text-2xl font-bold tracking-tight">Email Control Center</h2>
                <p className="text-zinc-500">Monitor incoming work, response risk, and escalations.</p>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
                <OperationalMetricCard label="Open" value={metrics.open} />
                <OperationalMetricCard label="Unopened" value={metrics.unopened} accent="warning" />
                <OperationalMetricCard label="SLA at Risk" value={metrics.slaAtRisk} accent="warning" />
                <OperationalMetricCard label="SLA Breached" value={metrics.slaBreached} accent="danger" />
                <OperationalMetricCard label="Escalated" value={metrics.escalated} accent="danger" />
                <OperationalMetricCard label="Unassigned" value={metrics.unassigned} accent="warning" />
            </div>

            <div className="flex flex-col gap-4">
                <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold uppercase tracking-widest text-zinc-500">Needs attention now</h3>
                    <Link
                        href="/email/inbox"
                        className="flex items-center gap-1 text-sm text-zinc-400 hover:text-zinc-50 transition-colors"
                    >
                        Open full inbox <ArrowRight size={14} />
                    </Link>
                </div>
                <div className="flex flex-col gap-2">
                    {isLoading ? (
                        <div className="text-sm text-zinc-500 py-8 text-center">Loading…</div>
                    ) : needsAttention.length === 0 ? (
                        <div className="text-sm text-zinc-500 py-8 text-center border border-zinc-800/50 rounded-xl">
                            Nothing urgent right now.
                        </div>
                    ) : (
                        needsAttention.map((item) => <WorkItemRow key={item.id} item={item} />)
                    )}
                </div>
            </div>
        </div>
    );
}
