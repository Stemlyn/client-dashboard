"use client";

import { useState } from 'react';
import { cn } from '@/components/ui/dashboard-components';
import { TICKET_CATEGORIES, type TicketCategory } from '@/lib/tickets/ticket-code';

const CATEGORY_LABEL: Record<TicketCategory, string> = {
    SALES: 'Sales',
    LEAD: 'Lead',
    SUPPORT: 'Support',
    COMPLAINT: 'Complaint',
    INFO: 'Info',
};

/**
 * Lives inline in the conversation header, right where the ticket code
 * shows — not tucked behind the info panel — since assigning a category is
 * something an agent does while reading the email, not a side task. Nothing
 * is auto-guessed: a ticket stays "Uncategorized" (and keeps its plain
 * TKT-#### code) until an agent picks one here.
 */
export function CategoryControl({
    workItemId,
    ticketCode,
    isCategorized,
    onUpdated,
}: {
    workItemId: string;
    ticketCode: string | null;
    isCategorized: boolean;
    onUpdated: () => void;
}) {
    const [open, setOpen] = useState(false);
    const [submitting, setSubmitting] = useState(false);

    async function assign(category: TicketCategory) {
        setSubmitting(true);
        try {
            const res = await fetch(`/api/work-items/${workItemId}/category`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ category }),
            });
            if (res.ok) {
                setOpen(false);
                onUpdated();
            }
        } finally {
            setSubmitting(false);
        }
    }

    async function clear() {
        setSubmitting(true);
        try {
            const res = await fetch(`/api/work-items/${workItemId}/category`, { method: 'DELETE' });
            if (res.ok) {
                setOpen(false);
                onUpdated();
            }
        } finally {
            setSubmitting(false);
        }
    }

    return (
        <div className="relative shrink-0">
            <button
                onClick={() => setOpen((o) => !o)}
                className={cn(
                    'text-[10px] font-bold tracking-wide px-1.5 py-0.5 rounded transition-colors whitespace-nowrap',
                    isCategorized
                        ? 'text-zinc-400 bg-zinc-800/60 hover:bg-zinc-800'
                        : 'text-amber-500 bg-amber-500/10 border border-dashed border-amber-500/40 hover:bg-amber-500/20'
                )}
            >
                {isCategorized ? ticketCode : 'Uncategorized'}
            </button>
            {open && (
                <>
                    <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
                    <div className="absolute z-50 top-full left-0 mt-1.5 w-40 rounded-lg border border-zinc-800 bg-zinc-900 shadow-xl p-1 flex flex-col gap-0.5">
                        <span className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-widest text-zinc-600">
                            Categorize
                        </span>
                        {TICKET_CATEGORIES.map((c) => (
                            <button
                                key={c}
                                onClick={() => assign(c)}
                                disabled={submitting}
                                className="text-left px-2.5 py-1.5 rounded-md text-xs text-zinc-300 hover:bg-zinc-800 disabled:opacity-50 transition-colors"
                            >
                                {CATEGORY_LABEL[c]}
                            </button>
                        ))}
                        {isCategorized && (
                            <>
                                <div className="my-0.5 border-t border-zinc-800" />
                                <button
                                    onClick={clear}
                                    disabled={submitting}
                                    className="text-left px-2.5 py-1.5 rounded-md text-xs text-zinc-500 hover:bg-zinc-800 disabled:opacity-50 transition-colors"
                                >
                                    None
                                </button>
                            </>
                        )}
                    </div>
                </>
            )}
        </div>
    );
}
