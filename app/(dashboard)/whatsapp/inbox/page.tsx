"use client";

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ExternalLink, MessageCircle } from 'lucide-react';
import { cn } from '@/components/ui/dashboard-components';
import { useWorkItems } from '@/hooks/useWorkItems';
import { useWorkItem } from '@/hooks/useWorkItem';
import { WaChatRow } from '@/components/whatsapp/wa-chat-row';
import { WaWindowChip } from '@/components/whatsapp/wa-window-chip';
import { PriorityBadge } from '@/components/email/priority-badge';
import { WorkItemStatusBadge } from '@/components/email/work-item-status-badge';
import { MessageThread } from '@/components/email/message-thread';
import { EmailComposer } from '@/components/email/email-composer';
import type { WorkItemSummary, EmailMessageEntry } from '@/types/work-item';

type QuickFilter = 'all' | 'my_work' | 'unassigned' | 'unopened';

// Demo-only stand-in for "the current user" — matches the same placeholder
// the Email inbox uses, since there's no real per-user session yet.
const CURRENT_USER_NAME = 'Development User';

const FILTERS: { key: QuickFilter; label: string }[] = [
    { key: 'all', label: 'All' },
    { key: 'my_work', label: 'Assigned to me' },
    { key: 'unassigned', label: 'Unassigned' },
    { key: 'unopened', label: 'Unopened' },
];

function matchesFilter(item: WorkItemSummary, filter: QuickFilter): boolean {
    switch (filter) {
        case 'all': return true;
        case 'my_work': return item.assigneeName === CURRENT_USER_NAME;
        case 'unassigned': return item.assigneeName === null;
        case 'unopened': return item.status === 'UNOPENED';
    }
}

function initials(name: string): string {
    const parts = name.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return '?';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/**
 * A real two-pane WhatsApp Web-style inbox — a chat list on the left drives
 * an inline thread on the right, instead of reusing the email inbox's
 * navigate-to-a-full-page pattern. Below the `lg` breakpoint there's no
 * room for two panes, so the list falls back to being a plain list of
 * links into the existing full-screen conversation view (which is already
 * channel-aware) — see WaChatRow.
 */
export default function WhatsAppInboxPage() {
    const { data, isLoading } = useWorkItems();
    const [activeFilter, setActiveFilter] = useState<QuickFilter>('all');
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [editingDraft, setEditingDraft] = useState<EmailMessageEntry | null>(null);
    const bottomRef = useRef<HTMLDivElement>(null);

    const items: WorkItemSummary[] = data?.data ?? [];
    const filtered = useMemo(() => {
        return items.filter((wi) => {
            if (wi.channel !== 'WHATSAPP') return false;
            if (wi.isCompose) return false;
            return matchesFilter(wi, activeFilter);
        });
    }, [items, activeFilter]);

    // Open the most recent conversation by default — like WhatsApp
    // Web/Slack do — without an effect: derived straight from render so a
    // selection that scrolls out of the current filter falls back
    // automatically instead of pointing at a chat that's no longer listed.
    const effectiveSelectedId = selectedId && filtered.some((wi) => wi.id === selectedId)
        ? selectedId
        : (filtered[0]?.id ?? null);

    const { data: detailData, isLoading: detailLoading, refetch } = useWorkItem(effectiveSelectedId ?? '');
    const item = detailData?.data;
    const messageCount = item?.messages.length ?? 0;

    useEffect(() => {
        bottomRef.current?.scrollIntoView({ behavior: 'auto' });
    }, [messageCount]);

    return (
        <div className="-m-4 sm:-m-6 lg:-m-8 h-[calc(100vh-3rem)] flex bg-zinc-950">
            {/* LEFT: chat list */}
            <div className="w-full lg:w-[360px] shrink-0 border-r border-zinc-800/50 flex flex-col min-h-0">
                <div className="px-4 py-3.5 border-b border-zinc-800/50 flex flex-col gap-3 shrink-0">
                    <div className="flex items-center gap-2">
                        <span className="w-2 h-2 rounded-full bg-whatsapp shrink-0" />
                        <h2 className="text-base font-bold">WhatsApp</h2>
                    </div>
                    <div className="flex gap-1.5 overflow-x-auto">
                        {FILTERS.map((f) => (
                            <button
                                key={f.key}
                                onClick={() => setActiveFilter(f.key)}
                                className={cn(
                                    'px-2.5 py-1 rounded-lg text-xs whitespace-nowrap shrink-0 transition-colors',
                                    activeFilter === f.key
                                        ? 'bg-zinc-50 text-zinc-950 font-medium'
                                        : 'text-zinc-400 bg-zinc-900/50 border border-zinc-800/50'
                                )}
                            >
                                {f.label}
                            </button>
                        ))}
                    </div>
                </div>

                <div className="flex-1 overflow-y-auto p-2 flex flex-col gap-1 min-h-0">
                    {isLoading ? (
                        <div className="text-sm text-zinc-500 py-20 text-center">Loading…</div>
                    ) : filtered.length === 0 ? (
                        <div className="flex flex-col items-center justify-center gap-3 py-20 text-zinc-500 text-center px-4">
                            <MessageCircle size={26} />
                            <span className="text-sm">No WhatsApp conversations match this filter.</span>
                        </div>
                    ) : (
                        filtered.map((wi) => (
                            <WaChatRow key={wi.id} item={wi} selected={wi.id === effectiveSelectedId} onSelect={setSelectedId} />
                        ))
                    )}
                </div>
            </div>

            {/* RIGHT: inline thread — desktop/tablet only. On mobile,
                WaChatRow's real navigation takes you to the full
                conversation page instead of an inline pane. */}
            <div className="hidden lg:flex lg:flex-col flex-1 min-w-0 min-h-0">
                {!effectiveSelectedId ? (
                    <div className="flex-1 flex items-center justify-center text-zinc-600 text-sm">
                        Select a conversation
                    </div>
                ) : detailLoading || !item ? (
                    <div className="flex-1 flex items-center justify-center text-zinc-500 text-sm">Loading…</div>
                ) : (
                    <>
                        <div className="flex items-center gap-3 px-4 sm:px-6 py-2.5 border-b border-zinc-800/50 glass shrink-0">
                            <div className="w-9 h-9 rounded-full bg-zinc-700/60 flex items-center justify-center text-xs font-bold text-zinc-300 shrink-0">
                                {initials(item.customerName)}
                            </div>
                            <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2">
                                    <span className="text-sm font-bold text-zinc-50 truncate">{item.customerName}</span>
                                    <WaWindowChip withinWindow={item.withinWindow} windowRemainingMinutes={item.windowRemainingMinutes} />
                                </div>
                                <div className="text-xs text-zinc-500 truncate">
                                    {item.customerEmail ? `+${item.customerEmail}` : ''}
                                </div>
                            </div>
                            <PriorityBadge priority={item.priority} />
                            <WorkItemStatusBadge status={item.status} />
                            <Link
                                href={`/email/work-items/${item.id}`}
                                className="p-2 rounded-lg text-zinc-400 hover:text-zinc-50 hover:bg-zinc-800/50 transition-colors shrink-0"
                                title="Open full details"
                            >
                                <ExternalLink size={16} />
                            </Link>
                        </div>

                        <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-4">
                            <MessageThread
                                messages={item.messages}
                                onEditDraft={setEditingDraft}
                                customerName={item.customerName}
                                customerEmail={item.customerEmail}
                                forceOpen
                                channel="WHATSAPP"
                            />
                            <div ref={bottomRef} />
                        </div>

                        <EmailComposer
                            workItem={item}
                            onSent={refetch}
                            editingDraft={editingDraft}
                            onDraftHandled={() => setEditingDraft(null)}
                            chatMode
                        />
                    </>
                )}
            </div>
        </div>
    );
}
