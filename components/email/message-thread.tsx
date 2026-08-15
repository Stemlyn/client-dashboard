"use client";

import { useState } from 'react';
import { ChevronDown, ChevronRight, StickyNote, Paperclip, PenLine, Check, CheckCheck, AlertTriangle } from 'lucide-react';
import { cn } from '@/components/ui/dashboard-components';
import { RichTextView } from '@/components/email/rich-text-editor';
import type { EmailMessageEntry } from '@/types/work-item';

type Channel = 'EMAIL' | 'WHATSAPP';

// Full escape, including quotes — the URL auto-link below inserts matches
// straight into an href="..." attribute, so a literal `"` in the source
// text must already be neutralized before that regex runs, or a crafted
// message could break out of the attribute (e.g. `https://x/"onmouseover=`).
function escapeHtml(s: string): string {
    return s
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/** WhatsApp text is plain text with at most bold/italic/strikethrough
 *  markdown (asterisk, underscore, tilde) — never HTML — so this never
 *  reuses the mail HTML path. Escapes first, then only ever injects
 *  markup this function itself generated over already-escaped text; no
 *  raw input reaches the DOM. */
function formatWhatsAppText(raw: string): string {
    let html = escapeHtml(raw);
    html = html.replace(/\*([^*\n]+)\*/g, '<strong>$1</strong>');
    html = html.replace(/_([^_\n]+)_/g, '<em>$1</em>');
    html = html.replace(/~([^~\n]+)~/g, '<s>$1</s>');
    // &quot;/&#39; are already-escaped entities at this point, not raw
    // quote characters, so this can no longer match past them into an
    // attribute-breaking position.
    html = html.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener noreferrer" class="underline">$1</a>');
    return html.replace(/\n/g, '<br/>');
}

function DeliveryTicks({ status }: { status: EmailMessageEntry['deliveryStatus'] }) {
    if (!status) return null;
    if (status === 'FAILED') return <AlertTriangle size={12} className="text-rose-400" />;
    if (status === 'READ') return <CheckCheck size={13} className="text-sky-400" />;
    if (status === 'DELIVERED') return <CheckCheck size={13} className="text-zinc-500" />;
    return <Check size={13} className="text-zinc-500" />;
}

function initials(name: string): string {
    const parts = name.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return '?';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function Avatar({ label, isYou }: { label: string; isYou: boolean }) {
    return (
        <div
            className={cn(
                'w-9 h-9 rounded-full flex items-center justify-center shrink-0 text-xs font-bold',
                isYou ? 'bg-emerald-500/15 text-emerald-400' : 'bg-zinc-700/60 text-zinc-300'
            )}
        >
            {initials(label)}
        </div>
    );
}

function MessageBody({ message, channel }: { message: EmailMessageEntry; channel: Channel }) {
    if (channel === 'WHATSAPP') {
        return (
            <p
                className="text-sm text-zinc-200 leading-relaxed"
                dangerouslySetInnerHTML={{ __html: formatWhatsAppText(message.bodyText) }}
            />
        );
    }
    // Both directions get the native-color surface: inbound is untrusted
    // third-party mail, but outbound carries the user's own signature
    // auto-inserted from Settings — just as likely to have its own
    // white-page-authored colors. See RichTextView's surface="mail" doc.
    if (message.bodyHtml) return <RichTextView html={message.bodyHtml} surface="mail" />;
    return <p className="text-sm text-zinc-300 whitespace-pre-line leading-relaxed">{message.bodyText}</p>;
}

function formatSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function AttachmentChips({ attachments, channel }: { attachments: EmailMessageEntry['attachments']; channel: Channel }) {
    if (attachments.length === 0) return null;
    return (
        <div className="flex flex-wrap gap-2 pt-1">
            {attachments.map((a) => {
                // WhatsApp users expect to see the photo/clip inline, not a
                // filename chip — email keeps the chip treatment for every
                // type since a mail thread is document-style, not chat.
                const isMedia = channel === 'WHATSAPP' && (a.contentType.startsWith('image/') || a.contentType.startsWith('video/'));
                if (isMedia) {
                    return (
                        <a key={a.id} href={`/api/attachments/${a.id}`} target="_blank" rel="noopener noreferrer" className="block rounded-lg overflow-hidden max-w-[240px]">
                            {a.contentType.startsWith('image/') ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img src={`/api/attachments/${a.id}`} alt={a.filename} className="max-w-full max-h-60 object-cover" />
                            ) : (
                                <video src={`/api/attachments/${a.id}`} controls className="max-w-full max-h-60" />
                            )}
                        </a>
                    );
                }
                return (
                    <a
                        key={a.id}
                        href={`/api/attachments/${a.id}`}
                        className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-zinc-800 text-xs text-zinc-300 hover:bg-zinc-700 transition-colors"
                    >
                        <Paperclip size={12} />
                        {a.filename} · {formatSize(a.size)}
                    </a>
                );
            })}
        </div>
    );
}

function MessageBubble({
    message,
    defaultOpen,
    onEditDraft,
    customerName,
    customerEmail,
    forceOpen = false,
    channel = 'EMAIL',
}: {
    message: EmailMessageEntry;
    defaultOpen: boolean;
    onEditDraft?: (message: EmailMessageEntry) => void;
    customerName: string;
    customerEmail: string;
    /** Chat view: every message is always visible, no click-to-expand. */
    forceOpen?: boolean;
    channel?: Channel;
}) {
    const [open, setOpen] = useState(defaultOpen);
    // WhatsApp bubbles are always fully visible regardless of what the
    // parent passes — a WhatsApp ticket should read like a chat everywhere
    // it's shown, not just in the dedicated chat-mode layout.
    const alwaysOpen = forceOpen || channel === 'WHATSAPP';
    const isOpen = alwaysOpen || open;
    const Tag = alwaysOpen ? 'div' : 'button';

    if (message.direction === 'DRAFT') {
        return (
            <button
                onClick={() => onEditDraft?.(message)}
                className="w-full flex items-center justify-between gap-3 px-4 py-3 rounded-xl border border-dashed border-zinc-700 bg-zinc-900/30 text-left hover:bg-zinc-800/50 transition-colors"
            >
                <div className="flex items-center gap-2 min-w-0">
                    <PenLine size={14} className="text-zinc-500 shrink-0" />
                    <span className="text-xs font-bold uppercase tracking-wide text-zinc-500 shrink-0">Draft</span>
                    <span className="text-sm text-zinc-400 truncate">
                        {message.subject || message.bodyText.slice(0, 60) || '(empty)'}
                    </span>
                    {message.attachments.length > 0 && (
                        <span className="flex items-center gap-1 text-[10px] text-zinc-600 shrink-0">
                            <Paperclip size={10} /> {message.attachments.length}
                        </span>
                    )}
                </div>
                <span className="text-[10px] text-zinc-600 shrink-0">Edit →</span>
            </button>
        );
    }

    if (message.direction === 'INTERNAL_NOTE') {
        return (
            <div className="flex items-start gap-2 p-3 rounded-xl bg-amber-500/5 border border-amber-500/20">
                <StickyNote size={14} className="text-amber-500 mt-0.5 shrink-0" />
                <div className="flex flex-col gap-1 min-w-0">
                    <div className="flex items-center gap-2 text-[10px] text-amber-500 font-bold uppercase tracking-wide">
                        Internal note — not visible to customer
                    </div>
                    <MessageBody message={message} channel={channel} />
                    <span className="text-[10px] text-zinc-600">{new Date(message.createdAt).toLocaleString()}</span>
                </div>
            </div>
        );
    }

    const isOutbound = message.direction === 'OUTBOUND';
    const senderLabel = isOutbound ? 'You' : customerName;
    // Only show the email as a secondary line when it's actually different
    // info — a contact with no captured display name has customerName
    // fall back to their email already, so showing it a second time here
    // was just the same address twice, low-contrast and redundant.
    const senderSub = isOutbound || customerName === customerEmail ? null : customerEmail;

    return (
        <div className={cn('flex gap-2.5', isOutbound && 'flex-row-reverse')}>
            <Avatar label={isOutbound ? 'Y' : senderLabel} isYou={isOutbound} />
            <div
                className={cn(
                    'flex-1 min-w-0 rounded-xl border overflow-hidden',
                    isOutbound ? 'border-emerald-500/20 bg-emerald-500/5' : 'border-zinc-800/50 bg-zinc-900/30'
                )}
            >
                <Tag
                    onClick={alwaysOpen ? undefined : () => setOpen((v) => !v)}
                    className={cn(
                        'w-full flex items-center justify-between gap-3 px-4 py-2.5',
                        !alwaysOpen && 'text-left',
                        isOutbound && 'flex-row-reverse'
                    )}
                >
                    <span className={cn('text-sm font-bold truncate', isOutbound ? 'text-emerald-500' : 'text-zinc-100')}>
                        {senderLabel}
                        {senderSub && <span className="text-zinc-400 font-normal text-xs"> · {senderSub}</span>}
                    </span>
                    <span className={cn('flex items-center gap-1.5 text-[11px] shrink-0', message.sentAt ? 'text-zinc-500' : 'text-rose-400')}>
                        {message.sentAt
                            ? new Date(message.sentAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
                            : `Not sent · ${new Date(message.createdAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`}
                        {isOutbound && channel === 'WHATSAPP' && message.sentAt && <DeliveryTicks status={message.deliveryStatus} />}
                        {!alwaysOpen && (isOpen ? <ChevronDown size={13} className="text-zinc-500" /> : <ChevronRight size={13} className="text-zinc-500" />)}
                    </span>
                </Tag>
                {isOpen && (
                    <div className="px-4 pb-4 flex flex-col gap-2">
                        {channel === 'EMAIL' && (message.toAddresses || message.ccAddresses) && (
                            <div className="text-[11px] text-zinc-400">
                                {message.toAddresses && <div>To: {message.toAddresses}</div>}
                                {message.ccAddresses && <div>Cc: {message.ccAddresses}</div>}
                            </div>
                        )}
                        <MessageBody message={message} channel={channel} />
                        <AttachmentChips attachments={message.attachments} channel={channel} />
                    </div>
                )}
            </div>
        </div>
    );
}

export function MessageThread({
    messages,
    onEditDraft,
    customerName,
    customerEmail,
    forceOpen = false,
    channel = 'EMAIL',
}: {
    messages: EmailMessageEntry[];
    onEditDraft?: (message: EmailMessageEntry) => void;
    customerName: string;
    customerEmail: string;
    forceOpen?: boolean;
    channel?: Channel;
}) {
    return (
        <div className="flex flex-col gap-3">
            {messages.map((message, idx) => (
                <MessageBubble
                    key={message.id}
                    message={message}
                    defaultOpen={idx === messages.length - 1}
                    forceOpen={forceOpen}
                    onEditDraft={onEditDraft}
                    customerName={customerName}
                    customerEmail={customerEmail}
                    channel={channel}
                />
            ))}
        </div>
    );
}
