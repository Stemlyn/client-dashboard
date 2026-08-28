"use client";

import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { Plus, CheckCircle2, XCircle, Clock, Inbox, Pencil } from 'lucide-react';
import { cn } from '@/components/ui/dashboard-components';
import { useToast } from '@/components/ui/toast';
import { ConfirmationDialog } from '@/components/dialogs/confirm-dialog';

interface RealConnection {
    id: string;
    email_address: string;
    display_name: string | null;
    status: 'CONNECTED' | 'ERROR' | 'DISCONNECTED' | 'PENDING';
    purpose: string | null;
    last_error: string | null;
    last_synced_at: string | null;
    auth_type: 'IMAP_SMTP' | 'MS_GRAPH_APP';
    imap_host: string | null;
    imap_port: number | null;
    created_at: string;
}

const STATUS_META: Record<RealConnection['status'], { icon: React.ElementType; label: string; color: string }> = {
    CONNECTED: { icon: CheckCircle2, label: 'Connected', color: 'text-emerald-500' },
    ERROR: { icon: XCircle, label: 'Connection Failed', color: 'text-rose-500' },
    DISCONNECTED: { icon: XCircle, label: 'Disconnected', color: 'text-zinc-500' },
    PENDING: { icon: Clock, label: 'Pending', color: 'text-amber-500' },
};

const KNOWN_PURPOSES = ['GENERAL', 'RECOVERY', 'SUPPORT', 'INFO', 'SALES'] as const;
const PURPOSE_LABEL: Record<string, string> = {
    GENERAL: 'General',
    RECOVERY: 'Recovery & Security',
    SUPPORT: 'Support',
    INFO: 'Info',
    SALES: 'Sales',
};

export default function EmailConnectionsPage() {
    const [connections, setConnections] = useState<RealConnection[] | null>(null);
    const [actingOn, setActingOn] = useState<string | null>(null);
    const [removeTarget, setRemoveTarget] = useState<RealConnection | null>(null);
    const [removing, setRemoving] = useState(false);
    const { showToast } = useToast();

    const load = useCallback(async () => {
        const res = await fetch('/api/settings/email-connections');
        const data = await res.json();
        setConnections(data.data || []);
    }, []);

    useEffect(() => {
        load();
    }, [load]);

    const handleTest = async (id: string) => {
        setActingOn(id);
        try {
            const res = await fetch(`/api/settings/email-connections/${id}/test`, { method: 'POST' });
            const data = await res.json();
            showToast(
                data.success ? 'Connection test succeeded.' : `Connection test failed: ${data.data?.last_error || 'unknown error'}`,
                data.success ? 'success' : 'error'
            );
            await load();
        } catch {
            showToast('Network error while testing.', 'error');
        } finally {
            setActingOn(null);
        }
    };

    const handleSync = async (id: string) => {
        setActingOn(id);
        try {
            const res = await fetch(`/api/settings/email-connections/${id}/sync`, { method: 'POST' });
            const data = await res.json();
            if (!res.ok || data.data?.error) {
                showToast(`Sync failed: ${data.data?.error || data.error || 'unknown error'}`, 'error');
            } else {
                showToast(`Synced — ${data.data.fetched} new message${data.data.fetched === 1 ? '' : 's'}.`, 'success');
            }
            await load();
        } catch {
            showToast('Network error while syncing.', 'error');
        } finally {
            setActingOn(null);
        }
    };

    // Soft pause — the row and its credentials stay put, IMAP polling and
    // outbound send both skip anything not CONNECTED. Reconnect flips it
    // back without re-entering anything.
    const handleSetStatus = async (id: string, status: 'CONNECTED' | 'DISCONNECTED') => {
        setActingOn(id);
        try {
            const res = await fetch(`/api/settings/email-connections/${id}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ status }),
            });
            if (!res.ok) {
                showToast(status === 'DISCONNECTED' ? 'Failed to disconnect.' : 'Failed to reconnect.', 'error');
                return;
            }
            showToast(status === 'DISCONNECTED' ? 'Disconnected — mailbox paused, credentials kept.' : 'Reconnected.', 'success');
            await load();
        } catch {
            showToast('Network error.', 'error');
        } finally {
            setActingOn(null);
        }
    };

    const handleRemove = async () => {
        if (!removeTarget) return;
        setRemoving(true);
        try {
            const res = await fetch(`/api/settings/email-connections/${removeTarget.id}`, { method: 'DELETE' });
            if (!res.ok) {
                showToast('Failed to remove.', 'error');
                return;
            }
            showToast('Connection removed.', 'success');
            setRemoveTarget(null);
            await load();
        } catch {
            showToast('Network error while removing.', 'error');
        } finally {
            setRemoving(false);
        }
    };

    const handlePurposeChange = async (id: string, purpose: string) => {
        setActingOn(id);
        try {
            const res = await fetch(`/api/settings/email-connections/${id}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ purpose }),
            });
            if (!res.ok) {
                showToast('Failed to update purpose.', 'error');
                return;
            }
            showToast(`Now sending as ${PURPOSE_LABEL[purpose] ?? purpose}.`, 'success');
            await load();
        } catch {
            showToast('Network error while updating.', 'error');
        } finally {
            setActingOn(null);
        }
    };

    return (
        <div className="flex flex-col gap-6">
            <div className="flex items-start justify-between gap-4">
                <div>
                    <h2 className="text-xl font-bold tracking-tight">Email Connections</h2>
                    <p className="text-zinc-500 text-sm">Connect and monitor the mailboxes that feed Stemlyn.</p>
                </div>
                <Link
                    href="/settings/email/new"
                    className="flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-black font-bold text-sm transition-colors shrink-0"
                >
                    <Plus size={16} /> Add Connection
                </Link>
            </div>

            {connections === null ? (
                <div className="text-sm text-zinc-500 py-8 text-center">Loading…</div>
            ) : connections.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-3 py-20 border border-dashed border-zinc-800/50 rounded-2xl text-zinc-600">
                    <Inbox size={28} />
                    <span className="text-sm">No email connections yet.</span>
                    <Link href="/settings/email/new" className="text-sm text-emerald-500 hover:text-emerald-400 font-medium">
                        Add your first connection →
                    </Link>
                </div>
            ) : (
                <div className="flex flex-col gap-3">
                    {connections.map((conn) => {
                        const meta = STATUS_META[conn.status];
                        const Icon = meta.icon;
                        return (
                            <div
                                key={conn.id}
                                className="flex flex-wrap items-center justify-between gap-4 p-5 rounded-xl border border-zinc-800/50 bg-zinc-900/30"
                            >
                                <div className="flex flex-col gap-1 min-w-0">
                                    <div className="flex items-center gap-2">
                                        <span className="text-sm font-bold text-zinc-50">
                                            {conn.display_name || 'IMAP / SMTP'}
                                        </span>
                                        <span className="px-1.5 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wide bg-zinc-800 text-zinc-400">
                                            {PURPOSE_LABEL[conn.purpose ?? 'GENERAL'] ?? conn.purpose}
                                        </span>
                                    </div>
                                    <span className="text-sm text-zinc-400">{conn.email_address}</span>
                                    <span className="text-xs text-zinc-600">
                                        {conn.auth_type === 'MS_GRAPH_APP' ? 'Microsoft Graph' : `${conn.imap_host}:${conn.imap_port}`}
                                    </span>
                                    <div className={cn('flex items-center gap-1.5 text-xs font-medium mt-1', meta.color)}>
                                        <Icon size={14} />
                                        {meta.label}
                                        {conn.last_synced_at && (
                                            <span className="text-zinc-600 font-normal">
                                                · last checked {new Date(conn.last_synced_at).toLocaleString()}
                                            </span>
                                        )}
                                    </div>
                                    {conn.last_error && (
                                        <span className="text-xs text-rose-400/80 mt-0.5">{conn.last_error}</span>
                                    )}
                                </div>
                                <div className="flex flex-wrap items-center gap-2">
                                    <select
                                        value={conn.purpose ?? 'GENERAL'}
                                        onChange={(e) => handlePurposeChange(conn.id, e.target.value)}
                                        disabled={actingOn === conn.id}
                                        className="px-2.5 py-1.5 rounded-lg text-xs font-medium text-zinc-300 bg-zinc-950/50 border border-zinc-700 hover:bg-zinc-800 transition-colors disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                                    >
                                        {KNOWN_PURPOSES.map((p) => (
                                            <option key={p} value={p}>{PURPOSE_LABEL[p]}</option>
                                        ))}
                                    </select>
                                    {conn.status === 'CONNECTED' && (
                                        <button
                                            onClick={() => handleSync(conn.id)}
                                            disabled={actingOn === conn.id}
                                            className="px-3 py-1.5 rounded-lg text-xs font-medium text-emerald-400 border border-emerald-500/20 hover:bg-emerald-500/10 transition-colors disabled:opacity-50"
                                        >
                                            {actingOn === conn.id ? 'Syncing…' : 'Sync Now'}
                                        </button>
                                    )}
                                    {conn.auth_type !== 'MS_GRAPH_APP' && (
                                        <button
                                            onClick={() => handleTest(conn.id)}
                                            disabled={actingOn === conn.id}
                                            className="px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-300 border border-zinc-700 hover:bg-zinc-800 transition-colors disabled:opacity-50"
                                        >
                                            {actingOn === conn.id ? 'Testing…' : 'Test Connection'}
                                        </button>
                                    )}
                                    {conn.auth_type !== 'MS_GRAPH_APP' && (
                                        <Link
                                            href={`/settings/email/${conn.id}/edit`}
                                            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-300 border border-zinc-700 hover:bg-zinc-800 transition-colors"
                                        >
                                            <Pencil size={12} /> Edit
                                        </Link>
                                    )}
                                    {conn.status === 'DISCONNECTED' ? (
                                        <button
                                            onClick={() => handleSetStatus(conn.id, 'CONNECTED')}
                                            disabled={actingOn === conn.id}
                                            className="px-3 py-1.5 rounded-lg text-xs font-medium text-emerald-400 border border-emerald-500/20 hover:bg-emerald-500/10 transition-colors disabled:opacity-50"
                                        >
                                            {actingOn === conn.id ? 'Reconnecting…' : 'Reconnect'}
                                        </button>
                                    ) : (
                                        <button
                                            onClick={() => handleSetStatus(conn.id, 'DISCONNECTED')}
                                            disabled={actingOn === conn.id}
                                            className="px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-400 border border-zinc-700 hover:bg-zinc-800 transition-colors disabled:opacity-50"
                                        >
                                            {actingOn === conn.id ? 'Disconnecting…' : 'Disconnect'}
                                        </button>
                                    )}
                                    <button
                                        onClick={() => setRemoveTarget(conn)}
                                        disabled={actingOn === conn.id}
                                        className="px-3 py-1.5 rounded-lg text-xs font-medium text-rose-400 border border-rose-500/20 hover:bg-rose-500/10 transition-colors disabled:opacity-50"
                                    >
                                        Remove
                                    </button>
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}

            <ConfirmationDialog
                isOpen={removeTarget !== null}
                onClose={() => setRemoveTarget(null)}
                onConfirm={handleRemove}
                title="Remove this connection?"
                description={`This permanently deletes ${removeTarget?.email_address ?? 'this connection'} and its saved credentials. This can't be undone — to keep the credentials and just pause it, use Disconnect instead.`}
                confirmLabel="Remove"
                variant="danger"
                isLoading={removing}
            />
        </div>
    );
}
