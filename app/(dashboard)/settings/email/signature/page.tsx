"use client";

import { useEffect, useState } from 'react';
import { Star, Pencil, Trash2, Plus, X } from 'lucide-react';
import { cn } from '@/components/ui/dashboard-components';
import { RichTextEditor, RichTextView } from '@/components/email/rich-text-editor';
import { useToast } from '@/components/ui/toast';

interface Signature {
    id: string;
    name: string;
    html: string;
    is_default: boolean;
}

export default function SignaturePage() {
    const [loaded, setLoaded] = useState(false);
    const [signatures, setSignatures] = useState<Signature[]>([]);
    const [autoNew, setAutoNew] = useState(false);
    const [autoReply, setAutoReply] = useState(false);
    const [editingId, setEditingId] = useState<string | null>(null); // null = not editing, 'new' = creating
    const [formName, setFormName] = useState('');
    const [formHtml, setFormHtml] = useState('');
    const [saving, setSaving] = useState(false);
    const { showToast } = useToast();

    const load = () =>
        fetch('/api/settings/signatures')
            .then((r) => r.json())
            .then((d) => {
                setSignatures(d.data?.signatures ?? []);
                setAutoNew(Boolean(d.data?.autoNew));
                setAutoReply(Boolean(d.data?.autoReply));
            })
            .finally(() => setLoaded(true));

    useEffect(() => {
        load();
    }, []);

    const updateFlags = async (next: { autoNew?: boolean; autoReply?: boolean }) => {
        setAutoNew((v) => next.autoNew ?? v);
        setAutoReply((v) => next.autoReply ?? v);
        await fetch('/api/settings/signatures', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(next),
        });
    };

    const startCreate = () => {
        setEditingId('new');
        setFormName('');
        setFormHtml('');
    };

    const startEdit = (sig: Signature) => {
        setEditingId(sig.id);
        setFormName(sig.name);
        setFormHtml(sig.html);
    };

    const cancelEdit = () => setEditingId(null);

    const save = async () => {
        if (!formName.trim()) {
            showToast('Give this signature a name.', 'error');
            return;
        }
        setSaving(true);
        try {
            const res =
                editingId === 'new'
                    ? await fetch('/api/settings/signatures', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ name: formName, html: formHtml }),
                      })
                    : await fetch(`/api/settings/signatures/${editingId}`, {
                          method: 'PATCH',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ name: formName, html: formHtml }),
                      });
            if (!res.ok) {
                showToast('Failed to save signature.', 'error');
                return;
            }
            showToast('Signature saved.', 'success');
            setEditingId(null);
            await load();
        } catch {
            showToast('Network error.', 'error');
        } finally {
            setSaving(false);
        }
    };

    const setDefault = async (id: string) => {
        await fetch(`/api/settings/signatures/${id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ is_default: true }),
        });
        await load();
    };

    const remove = async (id: string) => {
        await fetch(`/api/settings/signatures/${id}`, { method: 'DELETE' });
        await load();
    };

    if (!loaded) {
        return <div className="text-sm text-zinc-500 py-8 text-center">Loading…</div>;
    }

    return (
        <div className="flex flex-col gap-6 max-w-2xl">
            <div className="flex items-center justify-between">
                <div>
                    <h2 className="text-xl font-bold tracking-tight">Signatures</h2>
                    <p className="text-zinc-500 text-sm">Hold several and pick one per message in the composer, or none.</p>
                </div>
                {editingId === null && (
                    <button
                        onClick={startCreate}
                        className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-black font-bold text-sm transition-colors shrink-0"
                    >
                        <Plus size={15} /> New
                    </button>
                )}
            </div>

            {editingId !== null && (
                <div className="flex flex-col gap-3 p-4 rounded-xl border border-zinc-800/60 bg-zinc-900/40">
                    <div className="flex items-center justify-between">
                        <input
                            value={formName}
                            onChange={(e) => setFormName(e.target.value)}
                            placeholder="Signature name (e.g. Formal, Support)"
                            className="flex-1 bg-transparent text-sm font-medium text-zinc-100 placeholder:text-zinc-600 focus:outline-none"
                        />
                        <button onClick={cancelEdit} className="text-zinc-500 hover:text-zinc-300 shrink-0">
                            <X size={16} />
                        </button>
                    </div>
                    <RichTextEditor
                        key={editingId}
                        defaultValue={formHtml}
                        onChange={setFormHtml}
                        placeholder="Signature content…"
                        minHeightClass="min-h-[120px]"
                    />
                    <div className="flex items-center gap-2 self-end">
                        <button onClick={cancelEdit} className="px-3.5 py-1.5 rounded-lg text-zinc-400 text-sm hover:bg-zinc-800 transition-colors">
                            Cancel
                        </button>
                        <button
                            onClick={save}
                            disabled={saving}
                            className="px-3.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-black font-bold text-sm transition-colors disabled:opacity-50"
                        >
                            {saving ? 'Saving…' : 'Save'}
                        </button>
                    </div>
                </div>
            )}

            {signatures.length === 0 && editingId === null && (
                <div className="text-sm text-zinc-500 text-center py-8 border border-dashed border-zinc-800 rounded-xl">
                    No signatures yet — create one to use it in the composer.
                </div>
            )}

            <div className="flex flex-col gap-2">
                {signatures.map((sig) => (
                    <div key={sig.id} className="flex items-start gap-3 p-4 rounded-xl border border-zinc-800/50 bg-zinc-900/30">
                        <button
                            onClick={() => setDefault(sig.id)}
                            title={sig.is_default ? 'Default signature' : 'Set as default'}
                            className={cn('mt-0.5 shrink-0', sig.is_default ? 'text-amber-400' : 'text-zinc-700 hover:text-zinc-400')}
                        >
                            <Star size={15} fill={sig.is_default ? 'currentColor' : 'none'} />
                        </button>
                        <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2">
                                <span className="text-sm font-medium text-zinc-200">{sig.name}</span>
                                {sig.is_default && (
                                    <span className="text-[10px] font-bold uppercase tracking-widest text-amber-500 bg-amber-500/10 px-1.5 py-0.5 rounded">
                                        Default
                                    </span>
                                )}
                            </div>
                            <div className="mt-1 text-sm text-zinc-500 line-clamp-2">
                                <RichTextView html={sig.html} surface="mail" />
                            </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                            <button onClick={() => startEdit(sig)} className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-200 hover:bg-zinc-800/50">
                                <Pencil size={14} />
                            </button>
                            <button onClick={() => remove(sig.id)} className="p-1.5 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10">
                                <Trash2 size={14} />
                            </button>
                        </div>
                    </div>
                ))}
            </div>

            <div className="flex flex-col gap-3 p-4 rounded-xl border border-zinc-800/50 bg-zinc-900/30">
                <label className="flex items-center justify-between gap-4 cursor-pointer">
                    <div className="flex flex-col">
                        <span className="text-sm text-zinc-200">Add the default to new &amp; forwarded messages</span>
                        <span className="text-xs text-zinc-600">Composing a new message or forwarding one both start a fresh thread.</span>
                    </div>
                    <input
                        type="checkbox"
                        checked={autoNew}
                        onChange={(e) => updateFlags({ autoNew: e.target.checked })}
                        className="w-4 h-4 accent-emerald-500"
                    />
                </label>
                <label className="flex items-center justify-between gap-4 cursor-pointer">
                    <div className="flex flex-col">
                        <span className="text-sm text-zinc-200">Add the default to replies</span>
                        <span className="text-xs text-zinc-600">Applies to both Reply and Reply All. Can still be changed per-message.</span>
                    </div>
                    <input
                        type="checkbox"
                        checked={autoReply}
                        onChange={(e) => updateFlags({ autoReply: e.target.checked })}
                        className="w-4 h-4 accent-emerald-500"
                    />
                </label>
            </div>
        </div>
    );
}
