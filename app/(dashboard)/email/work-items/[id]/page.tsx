"use client";

import { use, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Info, X } from 'lucide-react';
import { useWorkItem } from '@/hooks/useWorkItem';
import { cn } from '@/components/ui/dashboard-components';
import { WorkItemStatusBadge, WORK_ITEM_STATUS_MEANING } from '@/components/email/work-item-status-badge';
import { PriorityBadge } from '@/components/email/priority-badge';
import { MessageThread } from '@/components/email/message-thread';
import { EmailComposer } from '@/components/email/email-composer';
import { ResponseControlPanel } from '@/components/email/response-control-panel';
import { EscalationChain } from '@/components/email/escalation-chain';
import { CategoryControl } from '@/components/email/category-control';
import type { EmailMessageEntry, WorkItemDetail } from '@/types/work-item';

function initials(name: string): string {
    const parts = name.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return '?';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/** The real audit trail — who did what, when. Shared between the permanent
    left column (xl+) and the mobile slide-over (below xl). */
function ActivityLog({ item }: { item: WorkItemDetail }) {
    return (
        <div className="flex flex-col gap-1">
            <span className="text-[10px] font-bold uppercase tracking-widest text-zinc-600 mb-2">Activity</span>
            {item.conversation.map((entry) => (
                <div key={entry.id} className="flex items-start gap-3">
                    <div className="w-1.5 h-1.5 rounded-full bg-zinc-600 mt-1.5 shrink-0" />
                    <div className="flex flex-col">
                        <span className="text-sm text-zinc-300">{entry.label}</span>
                        <span className="text-xs text-zinc-600">
                            {new Date(entry.timestamp).toLocaleString()}
                            {entry.actor ? ` · ${entry.actor}` : ''}
                        </span>
                    </div>
                </div>
            ))}
        </div>
    );
}

/** Type/department/assignment/status + SLA response control. Shared between
    the permanent right column (lg+) and the mobile slide-over (below lg). */
function InfoPanel({ item, onUpdated }: { item: WorkItemDetail; onUpdated: () => void }) {
    return (
        <>
            <div className="flex flex-col gap-4 p-4 rounded-2xl border border-zinc-800/50 bg-zinc-900/30">
                <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold uppercase tracking-widest text-zinc-600">Type</span>
                    <span className="text-sm text-zinc-300">{item.type}</span>
                </div>
                <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold uppercase tracking-widest text-zinc-600">Department</span>
                    <span className="text-sm text-zinc-300">{item.department}</span>
                </div>
                <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold uppercase tracking-widest text-zinc-600">Assigned to</span>
                    <span className="text-sm text-zinc-300">{item.assigneeName ?? 'Unassigned'}</span>
                </div>
                <div className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between">
                        <span className="text-[10px] font-bold uppercase tracking-widest text-zinc-600">Status</span>
                        <WorkItemStatusBadge status={item.status} />
                    </div>
                    <p className="text-xs text-zinc-600">{WORK_ITEM_STATUS_MEANING[item.status]}</p>
                </div>
            </div>

            <ResponseControlPanel item={item} onUpdated={onUpdated} />
        </>
    );
}

/**
 * Full-screen chat view — opening a conversation takes over the whole
 * content area. Below `xl`, this is a single message column with an Info
 * icon opening a combined slide-over (activity + details) — the same
 * behavior as before. At `xl`+, where a centered-width layout would leave a
 * large empty gutter on either side, that space becomes two permanent
 * columns instead: the real activity/audit trail on the left, ticket
 * details + SLA control on the right. `-m-*` cancels the dashboard shell's
 * padding, and this route opts out of the shared max-w-7xl cap (see
 * app/(dashboard)/layout.tsx) so the columns have real room to work with.
 */
export default function WorkItemDetailPage({ params }: { params: Promise<{ id: string }> }) {
    const { id } = use(params);
    const { data, isLoading, refetch } = useWorkItem(id);
    const item = data?.data;
    const [editingDraft, setEditingDraft] = useState<EmailMessageEntry | null>(null);
    const [infoOpen, setInfoOpen] = useState(false);
    const bottomRef = useRef<HTMLDivElement>(null);
    const messageCount = item?.messages.length ?? 0;

    useEffect(() => {
        bottomRef.current?.scrollIntoView({ behavior: 'auto' });
    }, [messageCount]);

    const shellClass = '-m-4 sm:-m-6 lg:-m-8 h-[calc(100vh-3rem)] flex flex-col bg-zinc-950';

    if (isLoading) {
        return <div className={cn(shellClass, 'items-center justify-center text-sm text-zinc-500')}>Loading…</div>;
    }

    if (!item) {
        return (
            <div className={cn(shellClass, 'items-center justify-center gap-3 text-zinc-500')}>
                <span className="text-sm">Work item not found.</span>
                <Link href="/email/inbox" className="text-emerald-500 hover:text-emerald-400 text-sm">
                    Back to Inbox →
                </Link>
            </div>
        );
    }

    return (
        <div className={shellClass}>
            {/* Header */}
            <div className="flex items-center gap-3 px-4 sm:px-6 py-2.5 border-b border-zinc-800/50 glass shrink-0">
                <Link
                    href="/email/inbox"
                    className="p-2 -ml-2 rounded-lg text-zinc-400 hover:text-zinc-50 hover:bg-zinc-800/50 transition-colors shrink-0"
                    aria-label="Back to Inbox"
                >
                    <ArrowLeft size={18} />
                </Link>
                <div className="w-9 h-9 rounded-full bg-zinc-700/60 flex items-center justify-center text-xs font-bold text-zinc-300 shrink-0">
                    {initials(item.customerName)}
                </div>
                <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-zinc-50 truncate">{item.customerName}</span>
                        <CategoryControl
                            workItemId={item.id}
                            ticketCode={item.ticketCode}
                            isCategorized={item.category != null}
                            onUpdated={refetch}
                        />
                    </div>
                    <div className="text-xs text-zinc-500 truncate">{item.subject}</div>
                </div>
                <PriorityBadge priority={item.priority} />
                <WorkItemStatusBadge status={item.status} />
                <button
                    onClick={() => setInfoOpen(true)}
                    className="xl:hidden p-2 rounded-lg text-zinc-400 hover:text-zinc-50 hover:bg-zinc-800/50 transition-colors shrink-0"
                    aria-label="Conversation details"
                >
                    <Info size={18} />
                </button>
            </div>

            {/* Body: activity log | messages + composer | ticket info — the
                side columns only appear where there's real room (xl+);
                below that it's the single-column view + slide-over. */}
            <div className="flex-1 min-h-0 flex overflow-hidden">
                <div className="hidden xl:flex xl:flex-col w-64 shrink-0 border-r border-zinc-800/50 overflow-y-auto p-4">
                    <ActivityLog item={item} />
                </div>

                <div className="flex-1 min-w-0 flex flex-col">
                    <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-4">
                        <MessageThread
                            messages={item.messages}
                            onEditDraft={setEditingDraft}
                            customerName={item.customerName}
                            customerEmail={item.customerEmail}
                            forceOpen
                            channel={item.channel}
                        />
                        {(item.escalation.steps.length > 1 || item.escalated) && (
                            <div className="mt-4 p-4 rounded-xl border border-zinc-800/50 bg-zinc-900/30">
                                <span className="text-[10px] font-bold uppercase tracking-widest text-zinc-600 block mb-3">Escalation</span>
                                <EscalationChain data={item.escalation} />
                            </div>
                        )}
                        <div ref={bottomRef} />
                    </div>

                    {/* Compose bar — sticky at the bottom of the center column only */}
                    <EmailComposer
                        workItem={item}
                        onSent={refetch}
                        editingDraft={editingDraft}
                        onDraftHandled={() => setEditingDraft(null)}
                        chatMode
                    />
                </div>

                <div className="hidden xl:flex xl:flex-col w-80 shrink-0 border-l border-zinc-800/50 overflow-y-auto p-4 gap-4">
                    <InfoPanel item={item} onUpdated={refetch} />
                </div>
            </div>

            {/* Mobile/tablet fallback — combined slide-over below xl */}
            {infoOpen && (
                <div className="fixed inset-0 z-50 flex justify-end xl:hidden" onClick={() => setInfoOpen(false)}>
                    <div className="absolute inset-0 bg-black/60" />
                    <div
                        className="relative w-full max-w-sm bg-zinc-950 border-l border-zinc-800/50 h-full overflow-y-auto p-5 flex flex-col gap-5"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="flex items-center justify-between">
                            <span className="text-sm font-bold text-zinc-200">Conversation details</span>
                            <button onClick={() => setInfoOpen(false)} className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-200 hover:bg-zinc-800/50">
                                <X size={16} />
                            </button>
                        </div>

                        <InfoPanel item={item} onUpdated={refetch} />
                        <ActivityLog item={item} />
                    </div>
                </div>
            )}
        </div>
    );
}
