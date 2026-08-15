"use client";

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Paperclip, Send } from 'lucide-react';

interface SentRow {
    id: string;
    workItemId: string;
    workItemSubject: string;
    toAddresses: string;
    ccAddresses: string;
    subject: string | null;
    bodyText: string;
    sentAt: string;
    attachmentCount: number;
}

export default function SentPage() {
    const [rows, setRows] = useState<SentRow[] | null>(null);

    useEffect(() => {
        fetch('/api/emails/sent')
            .then((r) => r.json())
            .then((d) => setRows(d.data ?? []));
    }, []);

    return (
        <div className="flex flex-col gap-6">
            <div>
                <h2 className="text-2xl font-bold tracking-tight">Sent</h2>
                <p className="text-zinc-500">Messages that actually left through your connected mailbox.</p>
            </div>

            {rows === null ? (
                <div className="text-sm text-zinc-500 py-20 text-center">Loading…</div>
            ) : rows.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-3 py-20 text-zinc-500 border border-dashed border-zinc-800/50 rounded-xl">
                    <Send size={28} />
                    <span className="text-sm">Nothing sent yet.</span>
                </div>
            ) : (
                <div className="flex flex-col gap-2">
                    {rows.map((row) => (
                        <Link
                            key={row.id}
                            href={`/email/work-items/${row.workItemId}`}
                            className="flex items-start justify-between gap-4 p-4 rounded-xl border border-zinc-800/50 bg-zinc-900/30 hover:bg-zinc-800/40 transition-colors"
                        >
                            <div className="flex flex-col gap-1 min-w-0">
                                <div className="flex items-center gap-2 text-sm">
                                    <span className="text-zinc-500">To:</span>
                                    <span className="text-zinc-200 font-medium truncate">{row.toAddresses}</span>
                                </div>
                                <span className="text-sm text-zinc-300 truncate">{row.subject || row.workItemSubject}</span>
                                <span className="text-xs text-zinc-600 truncate">{row.bodyText.slice(0, 120)}</span>
                            </div>
                            <div className="flex flex-col items-end gap-1 shrink-0 text-xs text-zinc-600">
                                <span>{new Date(row.sentAt).toLocaleString()}</span>
                                {row.attachmentCount > 0 && (
                                    <span className="flex items-center gap-1">
                                        <Paperclip size={11} /> {row.attachmentCount}
                                    </span>
                                )}
                            </div>
                        </Link>
                    ))}
                </div>
            )}
        </div>
    );
}
