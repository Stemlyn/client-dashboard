"use client";

import { WorkItemRow } from '@/components/email/work-item-row';
import { useWorkItems } from '@/hooks/useWorkItems';
import type { WorkItemSummary } from '@/types/work-item';

// No real per-user session yet — this matches the single seeded admin user
// (see components/layout/dashboard-layout.tsx / /api/me), same limitation
// noted throughout the app.
const CURRENT_USER = 'Development User';

function mine(items: WorkItemSummary[]) {
    // Compose-started mail has nothing pending on your side by definition —
    // same reasoning as excluding it from the Inbox.
    return items.filter((i) => i.assigneeName === CURRENT_USER && !i.isCompose);
}

const SECTIONS: { title: string; description: string; filter: (i: WorkItemSummary) => boolean }[] = [
    {
        title: 'Needs Action',
        description: 'Not yet acknowledged or responded to.',
        filter: (i) => i.status === 'UNOPENED' || i.status === 'OPENED' || i.status === 'ACKNOWLEDGED',
    },
    {
        title: 'SLA At Risk',
        description: 'Running clock, approaching its deadline.',
        filter: (i) => i.sla.status === 'RUNNING' && i.sla.percentElapsed >= 80,
    },
    {
        title: 'Overdue',
        description: 'Past the SLA deadline.',
        filter: (i) => i.sla.status === 'BREACHED',
    },
    {
        title: 'Waiting for Customer',
        description: 'Responded — waiting to hear back.',
        filter: (i) => i.status === 'RESPONDED',
    },
    {
        title: 'Recently Completed',
        description: 'Resolved or closed.',
        filter: (i) => i.status === 'RESOLVED' || i.status === 'CLOSED',
    },
];

export default function MyWorkPage() {
    const { data, isLoading } = useWorkItems();
    const myItems = mine(data?.data ?? []);

    return (
        <div className="flex flex-col gap-8">
            <div>
                <h2 className="text-2xl font-bold tracking-tight">My Work</h2>
                <p className="text-zinc-500">What do I personally need to act on?</p>
            </div>

            {isLoading ? (
                <div className="text-sm text-zinc-500 py-8 text-center">Loading…</div>
            ) : (
                SECTIONS.map((section) => {
                    const items = myItems.filter(section.filter);
                    return (
                        <div key={section.title} className="flex flex-col gap-3">
                            <div>
                                <h3 className="text-sm font-bold uppercase tracking-widest text-zinc-500">
                                    {section.title} <span className="text-zinc-700">({items.length})</span>
                                </h3>
                                <p className="text-xs text-zinc-600">{section.description}</p>
                            </div>
                            {items.length === 0 ? (
                                <div className="text-sm text-zinc-600 py-6 text-center border border-dashed border-zinc-800/50 rounded-xl">
                                    Nothing here.
                                </div>
                            ) : (
                                <div className="flex flex-col gap-2">
                                    {items.map((item) => (
                                        <WorkItemRow key={item.id} item={item} />
                                    ))}
                                </div>
                            )}
                        </div>
                    );
                })
            )}
        </div>
    );
}
