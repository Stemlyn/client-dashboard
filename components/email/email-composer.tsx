"use client";

import { useEffect, useRef, useState } from 'react';
import { Paperclip, X, Send, FileText, StickyNote, ChevronDown, ChevronUp, Trash2, Mail, Clock } from 'lucide-react';
import { cn } from '@/components/ui/dashboard-components';
import { useToast } from '@/components/ui/toast';
import { RichTextEditor } from '@/components/email/rich-text-editor';
import { SignatureControl, type ComposerSignature } from '@/components/email/signature-control';
import { escapeHtml, stripHtml } from '@/lib/html';
import type { WorkItemDetail, EmailMessageEntry, EmailAttachmentEntry } from '@/types/work-item';

const SIGNATURE_MARKER = 'data-stemlyn-signature';

function signatureBlockHtml(html: string): string {
    return `<div ${SIGNATURE_MARKER}="1"><p><br></p>${html}</div>`;
}

/** Swaps just the marked signature block within a body's HTML via DOMParser
 *  (never an innerHTML assignment), leaving everything else the agent
 *  typed untouched. Replaces in place when a marker already exists (so
 *  switching/toggling later preserves wherever it was first placed — e.g.
 *  before the quoted history on a reply) and only appends at the end as a
 *  fallback for turning a signature on where none existed yet. */
function spliceSignature(bodyHtml: string, signatureHtml: string | null): string {
    if (typeof window === 'undefined') return bodyHtml;
    const doc = new DOMParser().parseFromString(bodyHtml, 'text/html');
    const existing = doc.body.querySelector(`[${SIGNATURE_MARKER}]`);

    if (existing) {
        if (signatureHtml) {
            const replacementDoc = new DOMParser().parseFromString(signatureBlockHtml(signatureHtml), 'text/html');
            const replacement = replacementDoc.body.firstElementChild;
            if (replacement) existing.replaceWith(doc.importNode(replacement, true));
        } else {
            existing.remove();
        }
    } else if (signatureHtml) {
        const wrapperDoc = new DOMParser().parseFromString(signatureBlockHtml(signatureHtml), 'text/html');
        const wrapper = wrapperDoc.body.firstElementChild;
        if (wrapper) doc.body.appendChild(doc.importNode(wrapper, true));
    }

    return doc.body.innerHTML;
}

type ComposeMode = 'reply' | 'reply-all' | 'forward' | 'note' | 'edit-draft' | 'new';

interface MailboxStatus {
    connected: boolean;
    emailAddress?: string;
    lastSyncedAt?: string | null;
}

interface SignatureLibrary {
    list: (ComposerSignature & { html: string })[];
    autoNew: boolean;
    autoReply: boolean;
}

function fileToBase64(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
            const result = reader.result as string;
            resolve(result.split(',')[1] ?? '');
        };
        reader.onerror = reject;
        reader.readAsDataURL(file);
    });
}

// Client-side check only — the real enforcement is server-side in
// lib/whatsapp-media.ts before any Graph API upload. This just gives a
// faster "no" than a round-trip send failure would.
const WHATSAPP_MEDIA_LIMITS: Record<string, number> = {
    image: 5 * 1024 * 1024,
    video: 16 * 1024 * 1024,
    audio: 16 * 1024 * 1024,
};
const WHATSAPP_DOCUMENT_LIMIT = 100 * 1024 * 1024;

function whatsappSizeLimit(contentType: string): number {
    const category = Object.keys(WHATSAPP_MEDIA_LIMITS).find((c) => contentType.startsWith(`${c}/`));
    return category ? WHATSAPP_MEDIA_LIMITS[category] : WHATSAPP_DOCUMENT_LIMIT;
}

function minutesUntil(iso: string): number {
    return Math.round((new Date(iso).getTime() - Date.now()) / 60_000);
}

function quoteBlock(lastMessage: EmailMessageEntry, label: string): string {
    const quoted = lastMessage.bodyHtml || `<p>${escapeHtml(lastMessage.bodyText).replace(/\n/g, '<br/>')}</p>`;
    return `<p>${label}<br/>On ${new Date(lastMessage.createdAt).toLocaleString()}, wrote:</p><blockquote>${quoted}</blockquote>`;
}

/**
 * Handles three shapes of the same job:
 *  - replying/forwarding/noting inside an existing work item's thread
 *    (`workItem` set)
 *  - editing a draft reopened from that thread (`editingDraft` set)
 *  - starting a brand-new conversation with no thread yet (`standalone`) —
 *    the first Send/Save Draft atomically creates the work item via
 *    /api/emails/compose, then behaves exactly like the other two cases.
 */
export function EmailComposer({
    workItem,
    onSent,
    editingDraft,
    onDraftHandled,
    standalone = false,
    onCreated,
    chatMode = false,
}: {
    workItem?: WorkItemDetail;
    onSent: () => void;
    editingDraft?: EmailMessageEntry | null;
    onDraftHandled?: () => void;
    standalone?: boolean;
    onCreated?: (workItemId: string) => void;
    /** Compact, always-on sticky bar (like a chat app's message box) instead
     *  of the Reply/Reply-All/Forward/Note picker — used by the full-screen
     *  conversation view. Auto-starts in reply mode; Cc/Bcc/Subject/Forward
     *  live behind an expand toggle instead of always showing. */
    chatMode?: boolean;
}) {
    const [mode, setMode] = useState<ComposeMode | null>(null);
    const [draftId, setDraftId] = useState<string | null>(null);
    const [standaloneWorkItemId, setStandaloneWorkItemId] = useState<string | null>(null);
    const [to, setTo] = useState('');
    const [cc, setCc] = useState('');
    const [bcc, setBcc] = useState('');
    const [showCcBcc, setShowCcBcc] = useState(false);
    const [subject, setSubject] = useState('');
    const [body, setBody] = useState(''); // HTML — the canonical composed content
    const [editorResetKey, setEditorResetKey] = useState(0);
    const [attachments, setAttachments] = useState<File[]>([]);
    const [existingAttachments, setExistingAttachments] = useState<EmailAttachmentEntry[]>([]);
    const [removeAttachmentIds, setRemoveAttachmentIds] = useState<string[]>([]);
    const [sending, setSending] = useState(false);
    const [savingDraft, setSavingDraft] = useState(false);
    const [deleting, setDeleting] = useState(false);
    const [dragOver, setDragOver] = useState(false);
    const [mailbox, setMailbox] = useState<MailboxStatus | null>(null);
    const [signatureLib, setSignatureLib] = useState<SignatureLibrary | null>(null);
    const [selectedSignatureId, setSelectedSignatureId] = useState<string | null>(null);
    const [chatFieldsExpanded, setChatFieldsExpanded] = useState(false);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const toInputRef = useRef<HTMLInputElement>(null);
    const standaloneInitialized = useRef(false);
    const chatModeInitialized = useRef(false);
    const { showToast } = useToast();

    const activeWorkItemId = workItem?.id ?? standaloneWorkItemId;
    const isWhatsApp = workItem?.channel === 'WHATSAPP';

    useEffect(() => {
        fetch('/api/settings/email-connections')
            .then((r) => r.json())
            .then((d) => {
                const connected = (d.data || []).find((c: { status: string }) => c.status === 'CONNECTED');
                setMailbox(
                    connected
                        ? { connected: true, emailAddress: connected.email_address, lastSyncedAt: connected.last_synced_at }
                        : { connected: false }
                );
            })
            .catch(() => setMailbox({ connected: false }));

        fetch('/api/settings/signatures')
            .then((r) => r.json())
            .then((d) => {
                const list = (d.data?.signatures ?? []) as (ComposerSignature & { html: string })[];
                setSignatureLib({
                    list,
                    autoNew: Boolean(d.data?.autoNew),
                    autoReply: Boolean(d.data?.autoReply),
                });
            })
            .catch(() => setSignatureLib({ list: [], autoNew: false, autoReply: false }));
    }, []);

    const defaultSignature = signatureLib?.list.find((s) => s.is_default) ?? null;

    // A standalone composer opens straight into the full form — no
    // Reply/Forward/Note picker, since there's no thread to react to yet.
    // Waits for the signature library to resolve once so auto-insert can't
    // lose whatever the user already typed by re-running mid-edit.
    useEffect(() => {
        if (!standalone || standaloneInitialized.current || signatureLib === null) return;
        standaloneInitialized.current = true;
        setMode('new');
        const auto = signatureLib.autoNew ? defaultSignature : null;
        setSelectedSignatureId(auto?.id ?? null);
        setBody(spliceSignature('<p><br></p>', auto?.html ?? null));
        setEditorResetKey((k) => k + 1);
        // Land the cursor where a new message actually starts — the
        // recipient — instead of leaving it to whatever the browser
        // defaults to (often nothing, or the rich text body).
        requestAnimationFrame(() => toInputRef.current?.focus());
    }, [standalone, signatureLib]);

    // Opening a draft from the thread ("Edit draft") loads its persisted
    // fields into the same form used for reply/forward — the row is
    // updated in place (PATCH), never duplicated.
    useEffect(() => {
        if (!editingDraft) return;
        setMode('edit-draft');
        setDraftId(editingDraft.id);
        setTo(editingDraft.toAddresses);
        setCc(editingDraft.ccAddresses);
        setBcc(editingDraft.bccAddresses);
        setShowCcBcc(Boolean(editingDraft.ccAddresses || editingDraft.bccAddresses));
        setSubject(editingDraft.subject ?? '');
        setBody(editingDraft.bodyHtml || `<p>${escapeHtml(editingDraft.bodyText).replace(/\n/g, '<br/>')}</p>`);
        setEditorResetKey((k) => k + 1);
        setExistingAttachments(editingDraft.attachments);
        setRemoveAttachmentIds([]);
        setAttachments([]);
    }, [editingDraft]);

    const startCompose = (newMode: ComposeMode) => {
        if (!workItem) return;
        setMode(newMode);
        setDraftId(null);
        setExistingAttachments([]);
        setRemoveAttachmentIds([]);
        const lastMessage = workItem.messages[workItem.messages.length - 1];

        // Signatures are an email convention (HTML block with layout/images)
        // — WhatsApp is plain text, and the composer strips HTML before
        // sending, so auto-inserting one would just dump garbled signature
        // text into every reply. Never applies for a WhatsApp thread.
        if (newMode === 'reply' || newMode === 'reply-all') {
            const auto = !isWhatsApp && signatureLib?.autoReply ? defaultSignature : null;
            setSelectedSignatureId(auto?.id ?? null);
            const sigBlock = auto ? signatureBlockHtml(auto.html) : '';
            setSubject(workItem.subject.startsWith('Re:') ? workItem.subject : `Re: ${workItem.subject}`);
            setTo(workItem.customerEmail || '');
            setCc(newMode === 'reply-all' ? lastMessage?.ccAddresses ?? '' : '');
            setShowCcBcc(newMode === 'reply-all');
            setBody(`<p><br></p>${sigBlock}${quoteBlock(lastMessage, '---')}`);
        } else if (newMode === 'forward') {
            const auto = !isWhatsApp && signatureLib?.autoNew ? defaultSignature : null;
            setSelectedSignatureId(auto?.id ?? null);
            const sigBlock = auto ? signatureBlockHtml(auto.html) : '';
            setSubject(workItem.subject.startsWith('Fwd:') ? workItem.subject : `Fwd: ${workItem.subject}`);
            setTo('');
            setCc('');
            setShowCcBcc(false);
            setBody(`<p><br></p>${sigBlock}${quoteBlock(lastMessage, '--- Forwarded message ---')}`);
        } else {
            setSelectedSignatureId(null);
            setSubject('');
            setTo('');
            setCc('');
            setBcc('');
            setShowCcBcc(false);
            setBody('');
        }
        setEditorResetKey((k) => k + 1);
        setAttachments([]);
    };

    // Chat mode opens straight into reply, recipient prefilled — no picker,
    // no quoted-history block (the thread above the bar already shows every
    // prior message, so re-quoting the last one is just noise here, unlike
    // the document-style composer where the thread isn't otherwise visible).
    useEffect(() => {
        if (!chatMode || !workItem || chatModeInitialized.current || signatureLib === null) return;
        chatModeInitialized.current = true;
        setMode('reply');
        // See startCompose's comment — signatures don't apply to WhatsApp.
        const auto = !isWhatsApp && signatureLib.autoReply ? defaultSignature : null;
        setSelectedSignatureId(auto?.id ?? null);
        setSubject(workItem.subject.startsWith('Re:') ? workItem.subject : `Re: ${workItem.subject}`);
        setTo(workItem.customerEmail || '');
        setBody(spliceSignature('<p><br></p>', auto?.html ?? null));
        setEditorResetKey((k) => k + 1);
    }, [chatMode, workItem, signatureLib]);

    const discard = () => {
        setMode(null);
        setDraftId(null);
        setStandaloneWorkItemId(null);
        standaloneInitialized.current = false;
        setTo('');
        setCc('');
        setBcc('');
        setSubject('');
        setBody('');
        setAttachments([]);
        setExistingAttachments([]);
        setRemoveAttachmentIds([]);
        onDraftHandled?.();
    };

    const addFiles = (files: FileList | File[]) => {
        const incoming = Array.from(files);
        if (!isWhatsApp) {
            setAttachments((prev) => [...prev, ...incoming]);
            return;
        }
        const accepted: File[] = [];
        for (const f of incoming) {
            const limit = whatsappSizeLimit(f.type || 'application/octet-stream');
            if (f.size > limit) {
                showToast(`${f.name} is too large for WhatsApp (limit ${Math.round(limit / (1024 * 1024))}MB).`, 'error');
                continue;
            }
            accepted.push(f);
        }
        setAttachments((prev) => [...prev, ...accepted]);
    };

    // Toggling/switching signatures splices just that block within the
    // current body (see spliceSignature) rather than resetting the whole
    // editor, so nothing else the agent already typed is lost.
    const selectSignature = (id: string | null) => {
        setSelectedSignatureId(id);
        const html = signatureLib?.list.find((s) => s.id === id)?.html ?? null;
        setBody((prev) => spliceSignature(prev, html));
        setEditorResetKey((k) => k + 1);
    };

    const removeAttachment = (idx: number) => {
        setAttachments((prev) => prev.filter((_, i) => i !== idx));
    };

    const removeExistingAttachment = (id: string) => {
        setExistingAttachments((prev) => prev.filter((a) => a.id !== id));
        setRemoveAttachmentIds((prev) => [...prev, id]);
    };

    const deleteDraft = async () => {
        if (!draftId || !activeWorkItemId) return;
        setDeleting(true);
        try {
            const res = await fetch(`/api/work-items/${activeWorkItemId}/messages/${draftId}`, { method: 'DELETE' });
            if (!res.ok) {
                const data = await res.json();
                showToast(data.error || 'Failed to delete draft', 'error');
                return;
            }
            showToast('Draft deleted.', 'success');
            discard();
            onSent();
        } catch {
            showToast('Network error.', 'error');
        } finally {
            setDeleting(false);
        }
    };

    const submit = async (direction: 'OUTBOUND' | 'INTERNAL_NOTE' | 'DRAFT') => {
        const plainText = stripHtml(body);
        if (direction !== 'DRAFT' && !plainText) {
            showToast('Message body is empty.', 'error');
            return;
        }
        if (direction === 'OUTBOUND' && !to.trim()) {
            showToast('Add a recipient before sending.', 'error');
            return;
        }

        const setLoading = direction === 'DRAFT' ? setSavingDraft : setSending;
        setLoading(true);
        try {
            const attachmentPayload = await Promise.all(
                attachments.map(async (f) => ({
                    filename: f.name,
                    contentType: f.type || 'application/octet-stream',
                    contentBase64: await fileToBase64(f),
                }))
            );

            let res: Response;
            let creating = false;
            if (!activeWorkItemId) {
                // Standalone, nothing created yet — atomic create-and-send/save.
                creating = true;
                res = await fetch('/api/emails/compose', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        direction,
                        to_addresses: to || undefined,
                        cc_addresses: cc || undefined,
                        bcc_addresses: bcc || undefined,
                        subject: subject || undefined,
                        body_text: plainText,
                        body_html: body,
                        attachments: attachmentPayload,
                    }),
                });
            } else if (direction === 'DRAFT' && draftId) {
                res = await fetch(`/api/work-items/${activeWorkItemId}/messages/${draftId}`, {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        to_addresses: to,
                        cc_addresses: cc,
                        bcc_addresses: bcc,
                        subject,
                        body_text: plainText,
                        body_html: body,
                        addAttachments: attachmentPayload,
                        removeAttachmentIds,
                    }),
                });
            } else {
                res = await fetch(`/api/work-items/${activeWorkItemId}/messages`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        direction,
                        to_addresses: to || undefined,
                        cc_addresses: cc || undefined,
                        bcc_addresses: bcc || undefined,
                        subject: subject || undefined,
                        body_text: plainText,
                        body_html: body,
                        attachments: direction !== 'INTERNAL_NOTE' ? attachmentPayload : undefined,
                    }),
                });
            }
            const data = await res.json();

            if (!res.ok) {
                showToast(data.error || 'Failed to save message', 'error');
                return;
            }

            const newWorkItemId: string | null = creating ? data.data.workItemId : null;
            if (creating) {
                setStandaloneWorkItemId(newWorkItemId);
                if (direction === 'DRAFT') setDraftId(data.data.message.id);
                onCreated?.(newWorkItemId!);
            }

            if (direction === 'OUTBOUND') {
                if (data.sent) {
                    showToast('Sent.', 'success');
                    // A draft that was just sent is no longer a draft — the
                    // sent message is now the real record, so drop the stale row.
                    if (draftId && !creating) {
                        await fetch(`/api/work-items/${activeWorkItemId}/messages/${draftId}`, { method: 'DELETE' });
                    }
                } else {
                    showToast(`Saved, but not sent: ${data.sendError || 'unknown reason'}`, 'error');
                }
            } else if (direction === 'DRAFT') {
                showToast('Draft saved.', 'success');
            } else {
                showToast('Internal note added.', 'success');
            }

            // Standalone drafts stay open for continued editing — closing
            // now would forget the work item/draft id just created and the
            // next save would create a duplicate. Only a real send ends it.
            if (standalone && direction === 'DRAFT') {
                onSent();
                return;
            }

            discard();
            onSent();
        } catch {
            showToast('Network error.', 'error');
        } finally {
            setLoading(false);
        }
    };

    if (chatMode) {
        if (mode === null) {
            return <div className="h-16 border-t border-zinc-800/50 bg-zinc-950/50" />;
        }

        const isNote = mode === 'note';
        // WhatsApp's 24h customer-service window only blocks a real send —
        // an internal note is staff-only and never touches the Graph API,
        // so it stays available even when the window is closed.
        const withinWindow = !isWhatsApp || (workItem?.withinWindow ?? true);
        const canSend = stripHtml(body).trim().length > 0 && (isNote || withinWindow);
        const windowMinutesLeft = isWhatsApp && workItem?.windowExpiresAt ? minutesUntil(workItem.windowExpiresAt) : null;

        return (
            <div className="border-t border-zinc-800/50 bg-zinc-950/60 backdrop-blur-xl">
                {isWhatsApp && !withinWindow && (
                    <div className="flex items-center gap-2 px-4 py-2 text-xs text-amber-500 bg-amber-500/5 border-b border-amber-500/20">
                        <Clock size={13} className="shrink-0" />
                        24-hour window closed — free-form replies aren&apos;t allowed until the customer messages again. An internal note still works.
                    </div>
                )}
                {isWhatsApp && withinWindow && windowMinutesLeft !== null && windowMinutesLeft < 120 && (
                    <div className="flex items-center gap-2 px-4 py-1.5 text-[11px] text-amber-500/80 bg-amber-500/5 border-b border-amber-500/10">
                        <Clock size={11} className="shrink-0" />
                        Window closes in {windowMinutesLeft}m
                    </div>
                )}
                {!isWhatsApp && chatFieldsExpanded && (
                    <div className="px-4 pt-3 pb-2 flex flex-col gap-2 border-b border-zinc-800/50">
                        <div className="flex items-center gap-2">
                            <label className="text-xs text-zinc-500 w-8 shrink-0">To</label>
                            <input
                                value={to}
                                onChange={(e) => setTo(e.target.value)}
                                placeholder="recipient@example.com"
                                className="flex-1 bg-zinc-900/50 border border-zinc-800 rounded-lg px-2.5 py-1 text-xs text-zinc-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                            />
                        </div>
                        <div className="flex items-center gap-2">
                            <label className="text-xs text-zinc-500 w-8 shrink-0">Cc</label>
                            <input
                                value={cc}
                                onChange={(e) => setCc(e.target.value)}
                                className="flex-1 bg-zinc-900/50 border border-zinc-800 rounded-lg px-2.5 py-1 text-xs text-zinc-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                            />
                        </div>
                        <div className="flex items-center gap-2">
                            <label className="text-xs text-zinc-500 w-8 shrink-0">Subj</label>
                            <input
                                value={subject}
                                onChange={(e) => setSubject(e.target.value)}
                                className="flex-1 bg-zinc-900/50 border border-zinc-800 rounded-lg px-2.5 py-1 text-xs text-zinc-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                            />
                        </div>
                        <div className="flex items-center gap-2 pt-1">
                            <button
                                onClick={() => { setMode('forward'); setTo(''); setSubject(workItem?.subject.startsWith('Fwd:') ? workItem.subject : `Fwd: ${workItem?.subject ?? ''}`); const lm = workItem?.messages[workItem.messages.length - 1]; setBody(`<p><br></p>${lm ? quoteBlock(lm, '--- Forwarded message ---') : ''}`); setEditorResetKey((k) => k + 1); }}
                                className={cn('text-xs px-2.5 py-1 rounded-lg transition-colors', mode === 'forward' ? 'bg-zinc-50 text-zinc-950 font-medium' : 'text-zinc-400 border border-zinc-800 hover:bg-zinc-800')}
                            >
                                Forward
                            </button>
                        </div>
                    </div>
                )}

                {/* Attachment chips always visible here (not gated behind
                    the expand toggle) — a file attached from the collapsed
                    bar was previously invisible until you expanded fields,
                    which looked like attaching silently failed. */}
                {(attachments.length > 0 || existingAttachments.length > 0) && (
                    <div className="flex flex-wrap gap-2 px-4 pt-2">
                        {existingAttachments.map((a) => (
                            <div key={a.id} className="flex items-center gap-1.5 px-2 py-0.5 rounded-lg bg-zinc-800 text-[11px] text-zinc-300">
                                <FileText size={11} /> {a.filename}
                                <button onClick={() => removeExistingAttachment(a.id)} className="text-zinc-500 hover:text-rose-400"><X size={11} /></button>
                            </div>
                        ))}
                        {attachments.map((f, idx) => (
                            <div key={idx} className="flex items-center gap-1.5 px-2 py-0.5 rounded-lg bg-zinc-800 text-[11px] text-zinc-300">
                                <FileText size={11} /> {f.name}
                                <button onClick={() => removeAttachment(idx)} className="text-zinc-500 hover:text-rose-400"><X size={11} /></button>
                            </div>
                        ))}
                    </div>
                )}

                <div
                    className={cn('flex items-end gap-2 p-3', dragOver && 'bg-emerald-500/5')}
                    onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                    onDragLeave={() => setDragOver(false)}
                    onDrop={(e) => { e.preventDefault(); setDragOver(false); if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files); }}
                >
                    <input ref={fileInputRef} type="file" multiple className="hidden" onChange={(e) => e.target.files && addFiles(e.target.files)} />
                    <button
                        onClick={() => fileInputRef.current?.click()}
                        className="p-2 rounded-full text-zinc-500 hover:text-zinc-300 hover:bg-zinc-800/60 transition-colors shrink-0"
                        title="Attach files"
                        aria-label="Attach files"
                    >
                        <Paperclip size={17} />
                    </button>
                    {!isWhatsApp && signatureLib && signatureLib.list.length > 0 && (
                        <SignatureControl
                            signatures={signatureLib.list}
                            selectedId={selectedSignatureId}
                            onSelect={selectSignature}
                        />
                    )}
                    {!isWhatsApp && (
                        <button
                            onClick={() => setChatFieldsExpanded((v) => !v)}
                            className={cn('p-2 rounded-full transition-colors shrink-0', chatFieldsExpanded ? 'text-emerald-400 bg-emerald-500/10' : 'text-zinc-500 hover:text-zinc-300 hover:bg-zinc-800/60')}
                            title="To / Cc / Subject / Forward"
                            aria-label="Show To, Cc, Subject, and Forward"
                        >
                            <ChevronUp size={17} className={cn('transition-transform', !chatFieldsExpanded && 'rotate-180')} />
                        </button>
                    )}

                    <div className="flex-1 min-w-0 rounded-2xl bg-zinc-900/60 border border-zinc-800/60 px-1">
                        <RichTextEditor
                            key={editorResetKey}
                            defaultValue={body}
                            onChange={setBody}
                            placeholder={isNote ? 'Internal note — not visible to the customer…' : 'Message…'}
                            minHeightClass="min-h-[40px]"
                        />
                    </div>

                    <button
                        onClick={() => setMode(isNote ? 'reply' : 'note')}
                        className={cn('p-2 rounded-full transition-colors shrink-0', isNote ? 'text-amber-400 bg-amber-500/10' : 'text-zinc-500 hover:text-zinc-300 hover:bg-zinc-800/60')}
                        title={isNote ? 'Switch back to reply — currently writing an internal note' : 'Internal note (not visible to customer)'}
                        aria-label={isNote ? 'Switch back to reply' : 'Write an internal note instead of a reply'}
                    >
                        <StickyNote size={17} />
                    </button>
                    <button
                        onClick={() => submit(isNote ? 'INTERNAL_NOTE' : 'OUTBOUND')}
                        disabled={!canSend || sending}
                        className={cn(
                            'p-2.5 rounded-full shrink-0 transition-colors disabled:opacity-40 disabled:cursor-not-allowed',
                            isNote ? 'bg-amber-500 hover:bg-amber-600 text-black' : 'bg-emerald-500 hover:bg-emerald-600 text-black'
                        )}
                        title={isNote ? 'Add note' : 'Send'}
                        aria-label={isNote ? 'Add internal note' : 'Send message'}
                    >
                        <Send size={16} />
                    </button>
                </div>
                {isNote && (
                    <div className="px-4 pb-2 -mt-1 text-[10px] text-amber-500/80">
                        Writing an internal note — not visible to the customer.
                    </div>
                )}
            </div>
        );
    }

    if (mode === null) {
        if (standalone) {
            return <div className="text-sm text-zinc-500 py-8 text-center">Loading…</div>;
        }
        return (
            <div className="flex flex-col gap-3">
                {mailbox && (
                    <div
                        className={cn(
                            'flex items-center gap-2 text-xs px-3 py-2 rounded-lg border',
                            mailbox.connected
                                ? 'text-emerald-500 border-emerald-500/20 bg-emerald-500/5'
                                : 'text-amber-500 border-amber-500/20 bg-amber-500/5'
                        )}
                    >
                        <span className={cn('w-1.5 h-1.5 rounded-full', mailbox.connected ? 'bg-emerald-500' : 'bg-amber-500')} />
                        {mailbox.connected
                            ? `Connected · ${mailbox.emailAddress}${mailbox.lastSyncedAt ? ` · last synced ${new Date(mailbox.lastSyncedAt).toLocaleTimeString()}` : ''}`
                            : 'No mailbox connected — sends will be saved but not delivered until one is connected in Settings.'}
                    </div>
                )}
                <div className="flex gap-2">
                    <button onClick={() => startCompose('reply')} className="px-4 py-2 rounded-xl bg-zinc-50 text-zinc-950 font-bold text-sm hover:bg-zinc-200 transition-colors">
                        Reply
                    </button>
                    <button onClick={() => startCompose('reply-all')} className="px-4 py-2 rounded-xl border border-zinc-700 text-zinc-300 font-medium text-sm hover:bg-zinc-800 transition-colors">
                        Reply All
                    </button>
                    <button onClick={() => startCompose('forward')} className="px-4 py-2 rounded-xl border border-zinc-700 text-zinc-300 font-medium text-sm hover:bg-zinc-800 transition-colors">
                        Forward
                    </button>
                    <button onClick={() => startCompose('note')} className="px-4 py-2 rounded-xl border border-zinc-700 text-zinc-400 font-medium text-sm hover:bg-zinc-800 transition-colors flex items-center gap-1.5">
                        <StickyNote size={14} /> Note
                    </button>
                </div>
            </div>
        );
    }

    return (
        <div
            className={cn(
                'flex flex-col gap-4 p-5 rounded-2xl border transition-colors',
                dragOver ? 'border-emerald-500/50 bg-emerald-500/5' : 'border-zinc-800/60 bg-zinc-900/40'
            )}
            onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
            }}
        >
            {!standalone && (
                <div className="flex items-center justify-between">
                    <span className="text-xs font-bold uppercase tracking-widest text-zinc-500">
                        {mode === 'reply' && 'Reply'}
                        {mode === 'reply-all' && 'Reply All'}
                        {mode === 'forward' && 'Forward'}
                        {mode === 'note' && 'Internal Note'}
                        {mode === 'edit-draft' && 'Edit Draft'}
                        {mode === 'new' && 'New Message'}
                    </span>
                    <button onClick={discard} className="text-zinc-500 hover:text-zinc-300">
                        <X size={16} />
                    </button>
                </div>
            )}

            {mailbox && standalone && (
                <div
                    className={cn(
                        'flex items-center gap-3 text-sm px-3.5 py-2.5 rounded-xl border',
                        mailbox.connected
                            ? 'border-emerald-500/15 bg-emerald-500/[0.04]'
                            : 'border-amber-500/20 bg-amber-500/5'
                    )}
                >
                    <div
                        className={cn(
                            'w-7 h-7 rounded-full flex items-center justify-center shrink-0',
                            mailbox.connected ? 'bg-emerald-500/10 text-emerald-400' : 'bg-amber-500/10 text-amber-500'
                        )}
                    >
                        <Mail size={13} />
                    </div>
                    {mailbox.connected ? (
                        <span className="text-zinc-400">
                            Sending as <span className="text-zinc-200 font-medium">{mailbox.emailAddress}</span>
                        </span>
                    ) : (
                        <span className="text-amber-500 text-xs">
                            No mailbox connected — this will save but not deliver until one is connected in Settings.
                        </span>
                    )}
                </div>
            )}

            {mode !== 'note' && (
                <div className="rounded-xl border border-zinc-800/60 bg-zinc-950/30 overflow-hidden">
                    <div className="flex items-center gap-3 px-3.5 py-2.5 border-b border-zinc-800/60">
                        <label className="text-sm text-zinc-500 w-9 shrink-0">To</label>
                        <input
                            ref={toInputRef}
                            value={to}
                            onChange={(e) => setTo(e.target.value)}
                            placeholder="recipient@example.com"
                            className="flex-1 bg-transparent text-sm text-zinc-200 placeholder:text-zinc-600 focus:outline-none"
                        />
                        <button
                            onClick={() => setShowCcBcc((v) => !v)}
                            className="text-xs text-zinc-500 hover:text-zinc-300 shrink-0 flex items-center gap-0.5"
                        >
                            Cc/Bcc {showCcBcc ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                        </button>
                    </div>
                    {showCcBcc && (
                        <>
                            <div className="flex items-center gap-3 px-3.5 py-2.5 border-b border-zinc-800/60">
                                <label className="text-sm text-zinc-500 w-9 shrink-0">Cc</label>
                                <input value={cc} onChange={(e) => setCc(e.target.value)} className="flex-1 bg-transparent text-sm text-zinc-200 focus:outline-none" />
                            </div>
                            <div className="flex items-center gap-3 px-3.5 py-2.5 border-b border-zinc-800/60">
                                <label className="text-sm text-zinc-500 w-9 shrink-0">Bcc</label>
                                <input value={bcc} onChange={(e) => setBcc(e.target.value)} className="flex-1 bg-transparent text-sm text-zinc-200 focus:outline-none" />
                            </div>
                        </>
                    )}
                    <input
                        value={subject}
                        onChange={(e) => setSubject(e.target.value)}
                        placeholder="Subject"
                        className="w-full px-3.5 py-2.5 bg-transparent text-sm font-medium text-zinc-100 placeholder:text-zinc-600 placeholder:font-normal focus:outline-none"
                    />
                </div>
            )}

            <RichTextEditor
                key={editorResetKey}
                defaultValue={body}
                onChange={setBody}
                placeholder={mode === 'note' ? 'Internal note — not visible to the customer...' : 'Write your message...'}
                minHeightClass={standalone ? 'min-h-[280px]' : 'min-h-[160px]'}
            />

            {mode !== 'note' && (
                <>
                    {existingAttachments.length > 0 && (
                        <div className="flex flex-col gap-1.5">
                            <div className="flex flex-wrap gap-2">
                                {existingAttachments.map((a) => (
                                    <div key={a.id} className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-zinc-800 text-xs text-zinc-300">
                                        <FileText size={12} />
                                        {a.filename}
                                        <button onClick={() => removeExistingAttachment(a.id)} className="text-zinc-500 hover:text-rose-400">
                                            <X size={12} />
                                        </button>
                                    </div>
                                ))}
                            </div>
                            {mode === 'edit-draft' && (
                                <span className="text-[10px] text-amber-500">
                                    Saved attachments above won&apos;t be sent automatically — remove and reattach if you send this draft.
                                </span>
                            )}
                        </div>
                    )}
                    {attachments.length > 0 && (
                        <div className="flex flex-wrap gap-2">
                            {attachments.map((f, idx) => (
                                <div key={idx} className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-zinc-800 text-xs text-zinc-300">
                                    <FileText size={12} />
                                    {f.name}
                                    <button onClick={() => removeAttachment(idx)} className="text-zinc-500 hover:text-rose-400">
                                        <X size={12} />
                                    </button>
                                </div>
                            ))}
                        </div>
                    )}
                    <input
                        ref={fileInputRef}
                        type="file"
                        multiple
                        className="hidden"
                        onChange={(e) => e.target.files && addFiles(e.target.files)}
                    />
                    <div className="flex items-center gap-3">
                        <button
                            onClick={() => fileInputRef.current?.click()}
                            className="flex items-center gap-1.5 text-xs text-zinc-500 hover:text-zinc-300 w-fit"
                        >
                            <Paperclip size={13} /> Attach files (or drag & drop)
                        </button>
                        {!isWhatsApp && signatureLib && signatureLib.list.length > 0 && (
                            <SignatureControl
                                signatures={signatureLib.list}
                                selectedId={selectedSignatureId}
                                onSelect={selectSignature}
                            />
                        )}
                    </div>
                </>
            )}

            <div className="flex items-center gap-2 pt-2 border-t border-zinc-800/50">
                {mode === 'note' ? (
                    <button
                        onClick={() => submit('INTERNAL_NOTE')}
                        disabled={sending}
                        className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-black font-bold text-sm transition-colors disabled:opacity-50"
                    >
                        {sending ? 'Saving…' : 'Add Note'}
                    </button>
                ) : (
                    <>
                        <button
                            onClick={() => submit('OUTBOUND')}
                            disabled={sending}
                            className="flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-black font-bold text-sm transition-colors disabled:opacity-50"
                        >
                            <Send size={14} /> {sending ? 'Sending…' : 'Send'}
                        </button>
                        <button
                            onClick={() => submit('DRAFT')}
                            disabled={savingDraft}
                            className="px-4 py-2 rounded-xl border border-zinc-700 text-zinc-300 font-medium text-sm hover:bg-zinc-800 transition-colors disabled:opacity-50"
                        >
                            {savingDraft ? 'Saving…' : 'Save Draft'}
                        </button>
                        {(mode === 'edit-draft' || (standalone && draftId)) && (
                            <button
                                onClick={deleteDraft}
                                disabled={deleting}
                                className="flex items-center gap-1.5 px-4 py-2 rounded-xl text-rose-400 hover:bg-rose-500/10 font-medium text-sm transition-colors disabled:opacity-50"
                            >
                                <Trash2 size={14} /> {deleting ? 'Deleting…' : 'Delete Draft'}
                            </button>
                        )}
                    </>
                )}
                <button onClick={discard} className="px-4 py-2 rounded-xl text-zinc-500 hover:text-rose-400 font-medium text-sm transition-colors">
                    Discard
                </button>
            </div>
        </div>
    );
}
