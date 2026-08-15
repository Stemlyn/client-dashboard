"use client";

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Bell, Mail, ShieldAlert, CheckCheck, MessageCircle } from 'lucide-react';
import { cn } from '@/components/ui/dashboard-components';
import { useNotifications, type NotificationEntry } from '@/hooks/useNotifications';

function timeAgo(iso: string): string {
    const diffMs = Date.now() - new Date(iso).getTime();
    const mins = Math.floor(diffMs / 60_000);
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins}m ago`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours}h ago`;
    return `${Math.floor(hours / 24)}d ago`;
}

const TYPE_META: Record<NotificationEntry['type'], { icon: typeof Mail; color: string }> = {
    NEW_EMAIL: { icon: Mail, color: 'text-emerald-500 bg-emerald-500/10' },
    NEW_WHATSAPP: { icon: MessageCircle, color: 'text-emerald-500 bg-emerald-500/10' },
    SLA_BREACHED: { icon: ShieldAlert, color: 'text-rose-500 bg-rose-500/10' },
};

export function NotificationBell() {
    const [open, setOpen] = useState(false);
    const [popping, setPopping] = useState(false);
    const [prevUnreadCount, setPrevUnreadCount] = useState<number | null>(null);
    const containerRef = useRef<HTMLDivElement>(null);
    const router = useRouter();

    const { data } = useNotifications();
    const items = data?.data ?? [];
    const unreadCount = data?.unreadCount ?? 0;

    // A quiet pop when unread count goes UP specifically — not on every
    // poll, and not on the initial load (nothing "arrived" yet at mount).
    // Adjusted during render (React's own pattern for "derive state from a
    // prop change") rather than an effect, so there's no setState-in-effect
    // cascade — the effect below only owns clearing the pop after its timer.
    if (unreadCount !== prevUnreadCount) {
        if (prevUnreadCount !== null && unreadCount > prevUnreadCount) {
            setPopping(true);
        }
        setPrevUnreadCount(unreadCount);
    }

    useEffect(() => {
        if (!popping) return;
        const t = setTimeout(() => setPopping(false), 400);
        return () => clearTimeout(t);
    }, [popping]);

    useEffect(() => {
        if (typeof document === 'undefined') return;
        const baseTitle = 'Stemlyn';
        document.title = unreadCount > 0 ? `(${unreadCount}) ${baseTitle}` : baseTitle;
    }, [unreadCount]);

    useEffect(() => {
        const handleClickOutside = (e: MouseEvent) => {
            if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
                setOpen(false);
            }
        };
        if (open) document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, [open]);

    const markRead = async (id: string) => {
        await fetch(`/api/notifications/${id}/read`, { method: 'POST' });
    };

    const markAllRead = async () => {
        await fetch('/api/notifications/read-all', { method: 'POST' });
    };

    const handleItemClick = async (item: NotificationEntry) => {
        if (!item.read) await markRead(item.id);
        setOpen(false);
        if (item.work_item_id) {
            router.push(`/email/work-items/${item.work_item_id}`);
        }
    };

    return (
        <div ref={containerRef} className="relative">
            <button
                onClick={() => setOpen((v) => !v)}
                className="relative w-8 h-8 rounded-full bg-zinc-800 border border-zinc-700 flex items-center justify-center hover:border-zinc-600 transition-colors"
            >
                <Bell size={15} className="text-zinc-400" />
                {unreadCount > 0 && (
                    <span
                        className={cn(
                            'absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold flex items-center justify-center transition-transform',
                            popping && 'scale-125'
                        )}
                    >
                        {unreadCount > 9 ? '9+' : unreadCount}
                    </span>
                )}
            </button>

            {open && (
                <div className="absolute right-0 top-10 w-80 max-h-96 overflow-y-auto rounded-xl border border-zinc-800 bg-zinc-900 shadow-2xl z-50">
                    <div className="flex items-center justify-between px-4 py-3 border-b border-zinc-800/50">
                        <span className="text-sm font-bold text-zinc-200">Notifications</span>
                        {unreadCount > 0 && (
                            <button
                                onClick={markAllRead}
                                className="flex items-center gap-1 text-xs text-zinc-500 hover:text-zinc-300 transition-colors"
                            >
                                <CheckCheck size={12} /> Mark all read
                            </button>
                        )}
                    </div>

                    {items.length === 0 ? (
                        <div className="py-10 text-center text-sm text-zinc-600">No notifications yet.</div>
                    ) : (
                        <div className="flex flex-col">
                            {items.map((item) => {
                                const meta = TYPE_META[item.type];
                                const Icon = meta.icon;
                                return (
                                    <button
                                        key={item.id}
                                        onClick={() => handleItemClick(item)}
                                        className={cn(
                                            'flex items-start gap-3 px-4 py-3 text-left border-b border-zinc-800/30 last:border-b-0 hover:bg-zinc-800/40 transition-colors',
                                            !item.read && 'bg-zinc-800/20'
                                        )}
                                    >
                                        <div className={cn('w-7 h-7 rounded-lg flex items-center justify-center shrink-0', meta.color)}>
                                            <Icon size={13} />
                                        </div>
                                        <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                                            <div className="flex items-center gap-1.5">
                                                {!item.read && <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />}
                                                <span className="text-sm text-zinc-200 truncate font-medium">{item.title}</span>
                                            </div>
                                            {item.body && <span className="text-xs text-zinc-500 truncate">{item.body}</span>}
                                            <span className="text-[10px] text-zinc-600">{timeAgo(item.created_at)}</span>
                                        </div>
                                    </button>
                                );
                            })}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
