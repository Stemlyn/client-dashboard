"use client";

import { useEffect, useState, useCallback, useRef } from 'react';
import { BookOpen, CheckCircle2, Archive, RotateCcw, Trash2, Pencil, FileText, Link2, Loader2 } from 'lucide-react';
import { cn } from '@/components/ui/dashboard-components';
import { useToast } from '@/components/ui/toast';
import { ConfirmationDialog } from '@/components/dialogs/confirm-dialog';

interface KnowledgeItemSummary {
    id: string;
    title: string;
    content: string;
    category: string;
    source: string | null;
    source_url: string | null;
    pdf_filename: string | null;
    status: 'DRAFT' | 'APPROVED' | 'ARCHIVED';
    version: number;
    updated_at: string;
}

const STATUS_BADGE: Record<KnowledgeItemSummary['status'], string> = {
    DRAFT: 'text-zinc-400 bg-zinc-700/30',
    APPROVED: 'text-emerald-400 bg-emerald-500/10',
    ARCHIVED: 'text-zinc-600 bg-zinc-800/50',
};

function Field({
    label, placeholder, value, onChange,
}: {
    label: string;
    placeholder: string;
    value: string;
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
}) {
    return (
        <div className="flex flex-col gap-1.5">
            <label className="text-xs text-zinc-500">{label}</label>
            <input
                type="text"
                placeholder={placeholder}
                value={value}
                onChange={onChange}
                autoComplete="off"
                className="px-3 py-2 rounded-lg bg-zinc-900/50 border border-zinc-800 text-sm text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            />
        </div>
    );
}

function TextAreaField({
    label, placeholder, value, onChange,
}: {
    label: string;
    placeholder: string;
    value: string;
    onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => void;
}) {
    return (
        <div className="flex flex-col gap-1.5">
            <label className="text-xs text-zinc-500">{label}</label>
            <textarea
                placeholder={placeholder}
                value={value}
                onChange={onChange}
                rows={5}
                className="px-3 py-2 rounded-lg bg-zinc-900/50 border border-zinc-800 text-sm text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 resize-y"
            />
        </div>
    );
}

type FillKind = 'pdf' | 'website' | 'google';

export default function KnowledgeBaseSettingsPage() {
    const [items, setItems] = useState<KnowledgeItemSummary[] | null>(null);
    const [editing, setEditing] = useState<KnowledgeItemSummary | null>(null);
    const [adding, setAdding] = useState(false);
    const [title, setTitle] = useState('');
    const [category, setCategory] = useState('');
    const [source, setSource] = useState('');
    const [content, setContent] = useState('');
    const [saving, setSaving] = useState(false);
    const [actingOn, setActingOn] = useState<string | null>(null);
    const [removeTarget, setRemoveTarget] = useState<KnowledgeItemSummary | null>(null);
    const [removing, setRemoving] = useState(false);

    // --- Ingestion (PDF / Website / Google Profile) state ---
    const [websiteUrl, setWebsiteUrl] = useState('');
    const [googleUrl, setGoogleUrl] = useState('');
    const [pdfFile, setPdfFile] = useState<File | null>(null);
    const [sourceUrlDraft, setSourceUrlDraft] = useState('');
    const [fillBusy, setFillBusy] = useState<FillKind | null>(null);
    const [fillError, setFillError] = useState<string | null>(null);
    const [pendingFill, setPendingFill] = useState<{ apply: () => void; label: string } | null>(null);
    const [removeSourceTarget, setRemoveSourceTarget] = useState<KnowledgeItemSummary | null>(null);
    const [removingSource, setRemovingSource] = useState(false);

    const fillSessionRef = useRef(0);

    function invalidateFillSession() {
        fillSessionRef.current += 1;
    }

    const { showToast } = useToast();

    const loadItems = useCallback(() => {
        fetch('/api/settings/knowledge')
            .then((r) => r.json())
            .then((body) => setItems(body.data || []))
            .catch(() => showToast('Failed to load knowledge items.', 'error'));
    }, [showToast]);

    useEffect(() => {
        loadItems();
    }, [loadItems]);

    const resetForm = () => {
        invalidateFillSession();
        setTitle('');
        setCategory('');
        setSource('');
        setContent('');
        setEditing(null);
        setWebsiteUrl('');
        setGoogleUrl('');
        setPdfFile(null);
        setSourceUrlDraft('');
        setFillError(null);
        setFillBusy(null);
        setPendingFill(null);
    };

    const openAddForm = () => {
        resetForm();
        setAdding(true);
    };

    const openEditForm = (item: KnowledgeItemSummary) => {
        invalidateFillSession();
        setTitle(item.title);
        setCategory(item.category);
        setSource(item.source ?? '');
        setContent(item.content);
        setSourceUrlDraft(item.source_url ?? '');
        setWebsiteUrl('');
        setGoogleUrl('');
        setPdfFile(null);
        setFillError(null);
        setFillBusy(null);
        setPendingFill(null);
        setEditing(item);
        setAdding(true);
    };

    const canSave = title.trim().length > 0 && category.trim().length > 0 && content.trim().length > 0;

    function applyPdfFill(text: string, filename: string, file: File) {
        setContent(text);
        if (!title.trim()) {
            setTitle(filename.replace(/\.pdf$/i, ''));
        }
        setPdfFile(file);
        setSourceUrlDraft('');
    }

    function applyUrlFill(text: string, pageTitle: string, url: string) {
        setContent(text);
        if (pageTitle && !title.trim()) {
            setTitle(pageTitle);
        }
        setSourceUrlDraft(url);
        setPdfFile(null);
    }

    const requestFill = (label: string, doFill: () => void) => {
        if (pendingFill) return;
        if (content.trim()) {
            setPendingFill({ apply: doFill, label });
        } else {
            doFill();
        }
    };

    const handlePdfChosen = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        requestFill('the PDF', async () => {
            const mySession = fillSessionRef.current;
            setFillBusy('pdf');
            setFillError(null);
            try {
                const formData = new FormData();
                formData.append('file', file);
                const res = await fetch('/api/settings/knowledge/extract-pdf', { method: 'POST', body: formData });
                const body = await res.json();
                if (mySession !== fillSessionRef.current) return; // form context changed underneath this fetch — discard
                if (!res.ok) {
                    setFillError(body.error || 'Could not read that PDF.');
                    return;
                }
                applyPdfFill(body.data.text, body.data.filename ?? file.name, file);
                if (body.data.summarized === false) {
                    showToast('Summarization unavailable — showing the raw extracted text; feel free to trim it.', 'info');
                }
            } catch {
                if (mySession === fillSessionRef.current) {
                    setFillError('Network error while reading the PDF.');
                }
            } finally {
                if (mySession === fillSessionRef.current) {
                    setFillBusy(null);
                }
            }
        });
    };

    const handleFetchUrl = (kind: 'website' | 'google') => {
        const url = kind === 'website' ? websiteUrl : googleUrl;
        if (!url.trim()) return;
        requestFill(kind === 'website' ? 'the website' : 'the Google Profile page', async () => {
            const mySession = fillSessionRef.current;
            setFillBusy(kind);
            setFillError(null);
            try {
                const res = await fetch('/api/settings/knowledge/extract-url', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ url }),
                });
                const body = await res.json();
                if (mySession !== fillSessionRef.current) return; // form context changed underneath this fetch — discard
                if (!res.ok) {
                    setFillError(body.error || 'Could not fetch that page.');
                    return;
                }
                applyUrlFill(body.data.text, body.data.title ?? '', url);
                if (body.data.summarized === false) {
                    showToast('Summarization unavailable — showing the raw extracted text; feel free to trim it.', 'info');
                }
            } catch {
                if (mySession === fillSessionRef.current) {
                    setFillError('Network error while fetching that page.');
                }
            } finally {
                if (mySession === fillSessionRef.current) {
                    setFillBusy(null);
                }
            }
        });
    };

    const handleSave = async () => {
        if (!canSave) return;
        setSaving(true);
        try {
            const isEdit = editing !== null;
            const res = await fetch(isEdit ? `/api/settings/knowledge/${editing!.id}` : '/api/settings/knowledge', {
                method: isEdit ? 'PATCH' : 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    title, category, content,
                    source: source || undefined,
                    // A new PDF fill explicitly clears any stale source_url from a
                    // prior URL-based fill (undefined would leave an old source_url
                    // untouched on PATCH, which is wrong once the source has
                    // genuinely changed to a PDF).
                    source_url: pdfFile ? null : (sourceUrlDraft || undefined),
                }),
            });
            const body = await res.json();
            if (!res.ok) {
                showToast(body.error || 'Failed to save knowledge item.', 'error');
                return;
            }

            if (pdfFile) {
                try {
                    const formData = new FormData();
                    formData.append('file', pdfFile);
                    const pdfRes = await fetch(`/api/settings/knowledge/${body.data.id}/pdf`, { method: 'POST', body: formData });
                    if (!pdfRes.ok) {
                        showToast('Item saved, but the PDF file could not be stored.', 'error');
                    }
                } catch {
                    showToast('Item saved, but the PDF file could not be stored.', 'error');
                }
            }

            showToast(isEdit ? 'Knowledge item updated.' : 'Knowledge item created as draft.', 'success');
            setAdding(false);
            resetForm();
            loadItems();
        } catch {
            showToast('Network error while saving.', 'error');
        } finally {
            setSaving(false);
        }
    };

    const handleStatusChange = async (id: string, status: 'DRAFT' | 'APPROVED' | 'ARCHIVED') => {
        setActingOn(id);
        try {
            const res = await fetch(`/api/settings/knowledge/${id}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ status }),
            });
            if (!res.ok) {
                showToast('Failed to update status.', 'error');
                return;
            }
            loadItems();
        } catch {
            showToast('Network error while updating status.', 'error');
        } finally {
            setActingOn(null);
        }
    };

    const handleRemove = async () => {
        if (!removeTarget) return;
        setRemoving(true);
        try {
            const res = await fetch(`/api/settings/knowledge/${removeTarget.id}`, { method: 'DELETE' });
            if (!res.ok) {
                showToast('Failed to delete knowledge item.', 'error');
                return;
            }
            showToast('Knowledge item deleted.', 'success');
            setRemoveTarget(null);
            loadItems();
        } catch {
            showToast('Network error while deleting.', 'error');
        } finally {
            setRemoving(false);
        }
    };

    const handleRemoveSource = async () => {
        if (!removeSourceTarget) return;
        setRemovingSource(true);
        try {
            const res = await fetch(`/api/settings/knowledge/${removeSourceTarget.id}/source`, { method: 'DELETE' });
            if (!res.ok) {
                showToast('Failed to remove source.', 'error');
                return;
            }
            showToast('Source removed — the saved knowledge text is unchanged.', 'success');
            setRemoveSourceTarget(null);
            loadItems();
        } catch {
            showToast('Network error while removing source.', 'error');
        } finally {
            setRemovingSource(false);
        }
    };

    return (
        <div className="flex flex-col gap-6">
            <div>
                <h2 className="text-xl font-bold tracking-tight">Knowledge Base</h2>
                <p className="text-zinc-500 text-sm">
                    Approved business context — pricing, policies, FAQs — the AI is allowed to answer
                    from. Only APPROVED items are ever used; DRAFT items are invisible to it.
                </p>
            </div>

            {items === null ? (
                <div className="text-sm text-zinc-500 py-8 text-center">Loading…</div>
            ) : (
                <div className="flex flex-col gap-3">
                    {items.length === 0 && !adding && (
                        <div className="flex flex-col items-center justify-center gap-3 py-16 border border-dashed border-zinc-800/50 rounded-2xl text-zinc-600">
                            <BookOpen size={28} />
                            <span className="text-sm">No knowledge items yet — the AI has nothing approved to answer from.</span>
                        </div>
                    )}

                    {items.map((item) => (
                        <div
                            key={item.id}
                            className="flex items-center justify-between gap-4 p-4 rounded-xl border border-zinc-800/50 bg-zinc-900/30"
                        >
                            <div className="flex flex-col gap-0.5 min-w-0">
                                <div className="flex items-center gap-2">
                                    <span className="text-sm font-medium text-zinc-100 truncate">{item.title}</span>
                                    <span className={cn('text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded', STATUS_BADGE[item.status])}>
                                        {item.status}
                                    </span>
                                </div>
                                <span className="text-xs text-zinc-500 flex items-center gap-1.5 flex-wrap">
                                    {item.category}{item.source ? ` · ${item.source}` : ''} · v{item.version}
                                    {item.pdf_filename && (
                                        <a
                                            href={`/api/settings/knowledge/${item.id}/pdf`}
                                            target="_blank"
                                            rel="noreferrer"
                                            className="text-zinc-400 hover:text-zinc-200 underline underline-offset-2"
                                        >
                                            View original PDF
                                        </a>
                                    )}
                                    {item.source_url && !item.pdf_filename && (
                                        <a
                                            href={item.source_url}
                                            target="_blank"
                                            rel="noreferrer"
                                            className="text-zinc-400 hover:text-zinc-200 underline underline-offset-2 truncate max-w-[220px]"
                                        >
                                            {item.source_url}
                                        </a>
                                    )}
                                </span>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                                {(item.pdf_filename || item.source_url) && (
                                    <button
                                        onClick={() => setRemoveSourceTarget(item)}
                                        disabled={actingOn === item.id}
                                        className="px-2 py-1.5 rounded-lg text-xs text-zinc-500 hover:text-zinc-200 hover:bg-zinc-800 active:scale-[0.97] transition-all duration-150 disabled:opacity-50"
                                    >
                                        Remove source
                                    </button>
                                )}
                                <button
                                    onClick={() => openEditForm(item)}
                                    disabled={actingOn === item.id}
                                    className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-200 hover:bg-zinc-800 active:scale-[0.97] transition-all duration-150 disabled:opacity-50"
                                    aria-label={`Edit ${item.title}`}
                                >
                                    <Pencil size={14} />
                                </button>
                                {item.status !== 'APPROVED' && (
                                    <button
                                        onClick={() => handleStatusChange(item.id, 'APPROVED')}
                                        disabled={actingOn === item.id}
                                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-500 hover:bg-emerald-600 text-black active:scale-[0.97] transition-all duration-150 disabled:opacity-50"
                                    >
                                        <CheckCircle2 size={12} /> Approve
                                    </button>
                                )}
                                {item.status !== 'ARCHIVED' && (
                                    <button
                                        onClick={() => handleStatusChange(item.id, 'ARCHIVED')}
                                        disabled={actingOn === item.id}
                                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-300 border border-zinc-700 hover:bg-zinc-800 active:scale-[0.97] transition-all duration-150 disabled:opacity-50"
                                    >
                                        <Archive size={12} /> Archive
                                    </button>
                                )}
                                {item.status === 'ARCHIVED' && (
                                    <button
                                        onClick={() => handleStatusChange(item.id, 'DRAFT')}
                                        disabled={actingOn === item.id}
                                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-300 border border-zinc-700 hover:bg-zinc-800 active:scale-[0.97] transition-all duration-150 disabled:opacity-50"
                                    >
                                        <RotateCcw size={12} /> Revert to Draft
                                    </button>
                                )}
                                <button
                                    onClick={() => setRemoveTarget(item)}
                                    disabled={actingOn === item.id}
                                    className="p-1.5 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 active:scale-[0.97] transition-all duration-150 disabled:opacity-50"
                                    aria-label={`Delete ${item.title}`}
                                >
                                    <Trash2 size={14} />
                                </button>
                            </div>
                        </div>
                    ))}

                    {adding ? (
                        <div className="flex flex-col gap-3 p-4 rounded-xl border border-zinc-800/50 bg-zinc-900/30">
                            <Field label="Title" placeholder="e.g. Support hours" value={title} onChange={(e) => setTitle(e.target.value)} />
                            <Field label="Category" placeholder="e.g. hours, pricing, policy" value={category} onChange={(e) => setCategory(e.target.value)} />
                            <Field label="Source (optional)" placeholder="Where this came from" value={source} onChange={(e) => setSource(e.target.value)} />

                            <div className="flex flex-col gap-2 p-3 rounded-lg border border-zinc-800/50 bg-zinc-950/30">
                                <span className="text-xs text-zinc-500">Fill content from</span>

                                <div className="flex items-center gap-2">
                                    <FileText size={14} className="text-zinc-600 shrink-0" />
                                    <input
                                        type="file"
                                        accept="application/pdf"
                                        onChange={handlePdfChosen}
                                        disabled={fillBusy !== null}
                                        className="text-xs text-zinc-400 file:mr-2 file:px-2 file:py-1 file:rounded file:border file:border-zinc-700 file:bg-zinc-800 file:text-zinc-300 file:text-xs disabled:opacity-50"
                                    />
                                    {fillBusy === 'pdf' && <Loader2 size={14} className="animate-spin text-zinc-500" />}
                                </div>

                                <div className="flex items-center gap-2">
                                    <Link2 size={14} className="text-zinc-600 shrink-0" />
                                    <input
                                        type="text"
                                        placeholder="Website URL"
                                        value={websiteUrl}
                                        onChange={(e) => setWebsiteUrl(e.target.value)}
                                        disabled={fillBusy !== null}
                                        className="flex-1 px-2 py-1.5 rounded-lg bg-zinc-900/50 border border-zinc-800 text-xs text-zinc-200 placeholder:text-zinc-600 focus:outline-none disabled:opacity-50"
                                    />
                                    <button
                                        onClick={() => handleFetchUrl('website')}
                                        disabled={fillBusy !== null || !websiteUrl.trim()}
                                        className="px-3 py-1.5 rounded-lg text-xs font-medium border border-zinc-700 text-zinc-300 hover:bg-zinc-800 active:scale-[0.97] transition-all duration-150 disabled:opacity-50 flex items-center gap-1.5"
                                    >
                                        {fillBusy === 'website' ? <Loader2 size={12} className="animate-spin" /> : 'Fetch'}
                                    </button>
                                </div>

                                <div className="flex items-center gap-2">
                                    <Link2 size={14} className="text-zinc-600 shrink-0" />
                                    <input
                                        type="text"
                                        placeholder="Google Profile URL"
                                        value={googleUrl}
                                        onChange={(e) => setGoogleUrl(e.target.value)}
                                        disabled={fillBusy !== null}
                                        className="flex-1 px-2 py-1.5 rounded-lg bg-zinc-900/50 border border-zinc-800 text-xs text-zinc-200 placeholder:text-zinc-600 focus:outline-none disabled:opacity-50"
                                    />
                                    <button
                                        onClick={() => handleFetchUrl('google')}
                                        disabled={fillBusy !== null || !googleUrl.trim()}
                                        className="px-3 py-1.5 rounded-lg text-xs font-medium border border-zinc-700 text-zinc-300 hover:bg-zinc-800 active:scale-[0.97] transition-all duration-150 disabled:opacity-50 flex items-center gap-1.5"
                                    >
                                        {fillBusy === 'google' ? <Loader2 size={12} className="animate-spin" /> : 'Fetch'}
                                    </button>
                                </div>

                                {fillBusy && <span className="text-xs text-zinc-500">Reading & summarizing…</span>}
                                {fillError && <span className="text-xs text-rose-400">{fillError}</span>}
                            </div>

                            <TextAreaField label="Content" placeholder="The actual approved text the AI may use verbatim." value={content} onChange={(e) => setContent(e.target.value)} />
                            <div className="flex items-center gap-2">
                                <button
                                    onClick={handleSave}
                                    disabled={saving || !canSave || fillBusy !== null}
                                    className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 active:scale-[0.97] text-black font-bold text-sm transition-all duration-150 disabled:opacity-50"
                                >
                                    {saving ? 'Saving…' : editing ? 'Save Changes' : 'Save'}
                                </button>
                                <button
                                    onClick={() => { setAdding(false); resetForm(); }}
                                    disabled={saving || fillBusy !== null}
                                    className="px-4 py-2 rounded-xl text-zinc-400 hover:text-zinc-200 text-sm transition-all duration-150 disabled:opacity-50"
                                >
                                    Cancel
                                </button>
                            </div>
                        </div>
                    ) : (
                        <button
                            onClick={openAddForm}
                            className={cn(
                                'self-start px-4 py-2 rounded-xl text-sm font-medium border border-zinc-700 text-zinc-300 hover:bg-zinc-800 active:scale-[0.97] transition-all duration-150'
                            )}
                        >
                            Add Knowledge Item
                        </button>
                    )}
                </div>
            )}

            <ConfirmationDialog
                isOpen={removeTarget !== null}
                onClose={() => setRemoveTarget(null)}
                onConfirm={handleRemove}
                title="Delete this knowledge item?"
                description={`This permanently deletes "${removeTarget?.title ?? 'this item'}". This can't be undone.${removeTarget?.status === 'APPROVED' ? ' It is currently APPROVED — deleting it means the AI can no longer cite it.' : ''}`}
                confirmLabel="Delete"
                variant="danger"
                isLoading={removing}
            />

            <ConfirmationDialog
                isOpen={removeSourceTarget !== null}
                onClose={() => setRemoveSourceTarget(null)}
                onConfirm={handleRemoveSource}
                title="Remove source?"
                description="The saved knowledge text stays — only the link/file is deleted."
                confirmLabel="Remove source"
                variant="warning"
                isLoading={removingSource}
            />

            <ConfirmationDialog
                isOpen={pendingFill !== null}
                onClose={() => setPendingFill(null)}
                onConfirm={() => { pendingFill?.apply(); setPendingFill(null); }}
                title="Replace current content?"
                description={`This will replace what's currently in Content with the summary from ${pendingFill?.label ?? 'the new source'}.`}
                confirmLabel="Replace"
                variant="warning"
            />
        </div>
    );
}
