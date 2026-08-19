"use client";

import { useEffect, useState, useCallback } from 'react';
import { FolderSync, RefreshCw } from 'lucide-react';
import { cn } from '@/components/ui/dashboard-components';
import { useToast } from '@/components/ui/toast';

interface ConnectionOption {
    id: string;
    email_address: string;
    display_name: string | null;
}

interface FolderMapping {
    id: string;
    folder_path: string;
    enabled: boolean;
}

export default function MailboxMappingPage() {
    const [connections, setConnections] = useState<ConnectionOption[] | null>(null);
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [mappings, setMappings] = useState<FolderMapping[] | null>(null);
    const [discovering, setDiscovering] = useState(false);
    const [actingOn, setActingOn] = useState<string | null>(null);
    const { showToast } = useToast();

    useEffect(() => {
        fetch('/api/settings/email-connections')
            .then((r) => r.json())
            .then((body) => {
                const list: ConnectionOption[] = body.data || [];
                setConnections(list);
                if (list.length > 0) setSelectedId(list[0].id);
            });
    }, []);

    const loadMappings = useCallback((connectionId: string) => {
        setMappings(null);
        fetch(`/api/settings/email-connections/${connectionId}/folders`)
            .then((r) => r.json())
            .then((body) => setMappings(body.data || []));
    }, []);

    useEffect(() => {
        if (selectedId) loadMappings(selectedId);
    }, [selectedId, loadMappings]);

    const handleDiscover = async () => {
        if (!selectedId) return;
        setDiscovering(true);
        try {
            const res = await fetch(`/api/settings/email-connections/${selectedId}/folders/discover`, { method: 'POST' });
            const body = await res.json();
            if (!res.ok) {
                showToast(body.error || 'Failed to list folders.', 'error');
                return;
            }
            setMappings(body.data);
            showToast(`Found ${body.data.length} folder${body.data.length === 1 ? '' : 's'}.`, 'success');
        } catch {
            showToast('Network error while listing folders.', 'error');
        } finally {
            setDiscovering(false);
        }
    };

    const handleToggle = async (mappingId: string, enabled: boolean) => {
        if (!selectedId) return;
        setActingOn(mappingId);
        try {
            const res = await fetch(`/api/settings/email-connections/${selectedId}/folders/${mappingId}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ enabled }),
            });
            if (!res.ok) {
                showToast('Failed to update folder.', 'error');
                return;
            }
            setMappings((prev) => prev?.map((m) => (m.id === mappingId ? { ...m, enabled } : m)) ?? null);
        } catch {
            showToast('Network error while updating folder.', 'error');
        } finally {
            setActingOn(null);
        }
    };

    return (
        <div className="flex flex-col gap-6">
            <div>
                <h2 className="text-xl font-bold tracking-tight">Mailbox Mapping</h2>
                <p className="text-zinc-500 text-sm">Choose which folders on each connected mailbox get synced into Stemlyn.</p>
            </div>

            {connections === null ? (
                <div className="text-sm text-zinc-500 py-8 text-center">Loading…</div>
            ) : connections.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-3 py-20 border border-dashed border-zinc-800/50 rounded-2xl text-zinc-600">
                    <FolderSync size={28} />
                    <span className="text-sm">Connect a mailbox first, then configure its folders here.</span>
                </div>
            ) : (
                <>
                    {connections.length > 1 && (
                        <select
                            value={selectedId ?? ''}
                            onChange={(e) => setSelectedId(e.target.value)}
                            className="w-fit px-3 py-2 rounded-lg bg-zinc-900/50 border border-zinc-800 text-sm text-zinc-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                        >
                            {connections.map((c) => (
                                <option key={c.id} value={c.id}>{c.display_name || c.email_address}</option>
                            ))}
                        </select>
                    )}

                    {mappings === null ? (
                        <div className="text-sm text-zinc-500 py-8 text-center">Loading…</div>
                    ) : mappings.length === 0 ? (
                        <div className="flex flex-col items-center justify-center gap-3 py-16 border border-dashed border-zinc-800/50 rounded-2xl text-zinc-600">
                            <FolderSync size={28} />
                            <span className="text-sm">This mailbox&apos;s folders haven&apos;t been listed yet.</span>
                            <button
                                onClick={handleDiscover}
                                disabled={discovering}
                                className="flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 active:scale-[0.97] text-black font-bold text-sm transition-all duration-150 disabled:opacity-50"
                            >
                                {discovering ? 'Listing…' : 'Discover Folders'}
                            </button>
                        </div>
                    ) : (
                        <div className="flex flex-col gap-3">
                            <div className="flex items-center justify-between">
                                <span className="text-xs text-zinc-500">{mappings.length} folder{mappings.length === 1 ? '' : 's'} found</span>
                                <button
                                    onClick={handleDiscover}
                                    disabled={discovering}
                                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-300 border border-zinc-700 hover:bg-zinc-800 active:scale-[0.97] transition-all duration-150 disabled:opacity-50"
                                >
                                    <RefreshCw size={12} className={discovering ? 'animate-spin' : ''} />
                                    {discovering ? 'Rescanning…' : 'Rescan folders'}
                                </button>
                            </div>
                            {mappings.map((m) => (
                                <div key={m.id} className="flex items-center justify-between gap-4 p-4 rounded-xl border border-zinc-800/50 bg-zinc-900/30">
                                    <span className="text-sm font-mono text-zinc-200">{m.folder_path}</span>
                                    <button
                                        onClick={() => handleToggle(m.id, !m.enabled)}
                                        disabled={actingOn === m.id}
                                        className={cn(
                                            'px-3 py-1.5 rounded-lg text-xs font-medium border transition-all duration-150 active:scale-[0.97] disabled:opacity-50',
                                            m.enabled
                                                ? 'text-emerald-400 border-emerald-500/20 hover:bg-emerald-500/10'
                                                : 'text-zinc-400 border-zinc-700 hover:bg-zinc-800'
                                        )}
                                    >
                                        {actingOn === m.id ? '…' : m.enabled ? 'Syncing' : 'Not syncing'}
                                    </button>
                                </div>
                            ))}
                        </div>
                    )}
                </>
            )}
        </div>
    );
}
