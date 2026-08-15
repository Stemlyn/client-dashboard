import Link from 'next/link';
import { AlertTriangle } from 'lucide-react';
import { cn } from '@/components/ui/dashboard-components';
import { WaWindowChip } from './wa-window-chip';
import type { WorkItemSummary } from '@/types/work-item';

function initials(name: string): string {
    const parts = name.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return '?';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function relativeTime(iso: string): string {
    const date = new Date(iso);
    const now = new Date();
    const sameDay = date.toDateString() === now.toDateString();
    if (sameDay) return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';

    return date.toLocaleDateString([], { day: '2-digit', month: 'short' });
}

/**
 * A WhatsApp-list row — visually distinct from WorkItemRow (email) because
 * the interaction model is different: clicking it drives the two-pane
 * inbox's inline thread on desktop instead of a full-page navigation.
 * Still a real <Link> underneath so it degrades to a normal page nav
 * wherever that inline pane isn't shown (mobile/tablet, keyboard nav,
 * open-in-new-tab).
 */
export function WaChatRow({
    item,
    selected,
    onSelect,
}: {
    item: WorkItemSummary;
    selected: boolean;
    onSelect: (id: string) => void;
}) {
    const unread = item.status === 'UNOPENED';

    return (
        <Link
            href={`/email/work-items/${item.id}`}
            onClick={(e) => {
                // At the two-pane breakpoint, stay on this page and drive
                // the inline thread instead of navigating away from the list.
                if (typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches) {
                    e.preventDefault();
                    onSelect(item.id);
                }
            }}
            className={cn(
                'flex items-start gap-2.5 px-2.5 py-2.5 rounded-xl border transition-colors',
                selected
                    ? 'bg-zinc-800/70 border-zinc-700/50'
                    : item.escalated
                        ? 'border-rose-500/30 bg-rose-500/5 hover:bg-rose-500/10'
                        : 'border-transparent hover:bg-zinc-900/60'
            )}
        >
            <div className="relative shrink-0">
                <div
                    className={cn(
                        'w-9 h-9 rounded-full flex items-center justify-center text-[11px] font-bold',
                        unread ? 'bg-zinc-700/60 text-zinc-100' : 'bg-zinc-800 text-zinc-400'
                    )}
                >
                    {initials(item.customerName)}
                </div>
                <div
                    className="absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full bg-zinc-950 flex items-center justify-center ring-2 ring-zinc-950 bg-whatsapp"
                    title="WhatsApp"
                >
                    <svg width="8" height="8" viewBox="0 0 24 24" fill="#06120c">
                        <path d="M12.01 2C6.48 2 2 6.48 2 12c0 1.9.53 3.68 1.44 5.2L2 22l4.94-1.4A9.96 9.96 0 0 0 12.01 22C17.53 22 22 17.52 22 12S17.53 2 12.01 2Z" />
                    </svg>
                </div>
            </div>

            <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                    <span className={cn('text-sm truncate', unread ? 'font-bold text-zinc-50' : 'font-medium text-zinc-300')}>
                        {item.customerName}
                        {item.escalated && <AlertTriangle size={12} className="inline ml-1.5 -mt-0.5 text-rose-500" />}
                    </span>
                    <span className="text-[10.5px] text-zinc-600 shrink-0">{relativeTime(item.lastActivityAt)}</span>
                </div>
                <span className="text-xs text-zinc-500 truncate">{item.preview || '(no message)'}</span>
                <div className="flex items-center justify-between gap-2 mt-0.5">
                    <WaWindowChip withinWindow={item.withinWindow} windowRemainingMinutes={item.windowRemainingMinutes} />
                    {unread && (
                        <span className="min-w-[16px] h-[16px] px-1 rounded-full bg-whatsapp text-black text-[10px] font-extrabold flex items-center justify-center shrink-0">
                            1
                        </span>
                    )}
                </div>
            </div>
        </Link>
    );
}
