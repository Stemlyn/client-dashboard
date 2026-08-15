"use client";

import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { Plus, CheckCircle2, XCircle, Clock, MessageCircle, Copy, Check } from 'lucide-react';
import { cn } from '@/components/ui/dashboard-components';
import { useToast } from '@/components/ui/toast';

interface RealConnection {
    id: string;
    display_name: string | null;
    status: 'CONNECTED' | 'ERROR' | 'DISCONNECTED' | 'PENDING';
    purpose: string | null;
    last_error: string | null;
    last_synced_at: string | null;
    phone_number_id: string;
    display_phone_number: string;
    waba_id: string | null;
    created_at: string;
}

interface WebhookStatus {
    configured: boolean;
    webhookUrl: string;
    verifyToken: string | null;
}

const STATUS_META: Record<RealConnection['status'], { icon: React.ElementType; label: string; color: string }> = {
    CONNECTED: { icon: CheckCircle2, label: 'Connected', color: 'text-emerald-500' },
    ERROR: { icon: XCircle, label: 'Connection Failed', color: 'text-rose-500' },
    DISCONNECTED: { icon: XCircle, label: 'Disconnected', color: 'text-zinc-500' },
    PENDING: { icon: Clock, label: 'Pending', color: 'text-amber-500' },
};

const KNOWN_PURPOSES = ['GENERAL', 'RECOVERY', 'SUPPORT', 'SALES'] as const;
const PURPOSE_LABEL: Record<string, string> = {
    GENERAL: 'General',
    RECOVERY: 'Recovery & Security',
    SUPPORT: 'Support',
    SALES: 'Sales',
};

function CopyField({ value }: { value: string }) {
    const [copied, setCopied] = useState(false);
    return (
        <div className="flex items-center gap-2">
            <code className="flex-1 min-w-0 truncate px-2.5 py-1.5 rounded-lg bg-zinc-950/60 border border-zinc-800 text-xs text-zinc-300">
                {value}
            </code>
            <button
                type="button"
                onClick={() => {
                    navigator.clipboard.writeText(value);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                }}
                className="p-1.5 rounded-lg border border-zinc-700 text-zinc-400 hover:bg-zinc-800 transition-colors shrink-0"
                title="Copy"
            >
                {copied ? <Check size={13} className="text-emerald-500" /> : <Copy size={13} />}
            </button>
        </div>
    );
}

export default function WhatsAppConnectionsPage() {
    const [connections, setConnections] = useState<RealConnection[] | null>(null);
    const [webhook, setWebhook] = useState<WebhookStatus | null>(null);
    const [actingOn, setActingOn] = useState<string | null>(null);
    const { showToast } = useToast();

    const load = useCallback(async () => {
        const [connRes, webhookRes] = await Promise.all([
            fetch('/api/settings/whatsapp-connections'),
            fetch('/api/settings/whatsapp-connections/webhook-status'),
        ]);
        const connData = await connRes.json();
        const webhookData = await webhookRes.json();
        setConnections(connData.data || []);
        setWebhook(webhookData.data ?? null);
    }, []);

    useEffect(() => {
        load();
    }, [load]);

    const handleTest = async (id: string) => {
        setActingOn(id);
        try {
            const res = await fetch(`/api/settings/whatsapp-connections/${id}/test`, { method: 'POST' });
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

    const handleDisconnect = async (id: string) => {
        setActingOn(id);
        try {
            const res = await fetch(`/api/settings/whatsapp-connections/${id}`, { method: 'DELETE' });
            if (!res.ok) {
                showToast('Failed to disconnect.', 'error');
                return;
            }
            showToast('Number removed.', 'success');
            await load();
        } catch {
            showToast('Network error while disconnecting.', 'error');
        } finally {
            setActingOn(null);
        }
    };

    const handlePurposeChange = async (id: string, purpose: string) => {
        setActingOn(id);
        try {
            const res = await fetch(`/api/settings/whatsapp-connections/${id}`, {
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
                    <h2 className="text-xl font-bold tracking-tight">WhatsApp Numbers</h2>
                    <p className="text-zinc-500 text-sm">Connect Meta WhatsApp Business numbers that feed Stemlyn — same unified inbox as email.</p>
                </div>
                <Link
                    href="/settings/whatsapp/new"
                    className="flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-black font-bold text-sm transition-colors shrink-0"
                >
                    <Plus size={16} /> Add Number
                </Link>
            </div>

            {webhook && (
                <div className="p-5 rounded-2xl border border-zinc-800/50 bg-zinc-900/30 flex flex-col gap-3">
                    <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-zinc-50">Webhook</span>
                        <span
                            className={cn(
                                'flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wide',
                                webhook.configured ? 'bg-emerald-500/10 text-emerald-500' : 'bg-amber-500/10 text-amber-500'
                            )}
                        >
                            {webhook.configured ? 'Configured' : 'Pending setup'}
                        </span>
                    </div>
                    <p className="text-xs text-zinc-500">
                        Paste these into Meta App Dashboard → WhatsApp → Configuration, then click Verify and Save.
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="flex flex-col gap-1">
                            <span className="text-[10px] font-bold uppercase tracking-widest text-zinc-600">Callback URL</span>
                            <CopyField value={webhook.webhookUrl} />
                        </div>
                        <div className="flex flex-col gap-1">
                            <span className="text-[10px] font-bold uppercase tracking-widest text-zinc-600">Verify Token</span>
                            {webhook.verifyToken ? (
                                <CopyField value={webhook.verifyToken} />
                            ) : (
                                <span className="text-xs text-amber-500/80 px-2.5 py-1.5">
                                    Not set — add WHATSAPP_WEBHOOK_VERIFY_TOKEN and WHATSAPP_APP_SECRET to your environment.
                                </span>
                            )}
                        </div>
                    </div>
                </div>
            )}

            {connections === null ? (
                <div className="text-sm text-zinc-500 py-8 text-center">Loading…</div>
            ) : connections.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-3 py-20 border border-dashed border-zinc-800/50 rounded-2xl text-zinc-600">
                    <MessageCircle size={28} />
                    <span className="text-sm">No WhatsApp numbers connected yet.</span>
                    <Link href="/settings/whatsapp/new" className="text-sm text-emerald-500 hover:text-emerald-400 font-medium">
                        Add your first number →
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
                                className="flex items-center justify-between gap-4 p-5 rounded-xl border border-zinc-800/50 bg-zinc-900/30"
                            >
                                <div className="flex flex-col gap-1 min-w-0">
                                    <div className="flex items-center gap-2">
                                        <span className="text-sm font-bold text-zinc-50">
                                            {conn.display_name || conn.display_phone_number}
                                        </span>
                                        <span className="px-1.5 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wide bg-zinc-800 text-zinc-400">
                                            {PURPOSE_LABEL[conn.purpose ?? 'GENERAL'] ?? conn.purpose}
                                        </span>
                                    </div>
                                    <span className="text-sm text-zinc-400">{conn.display_phone_number}</span>
                                    <span className="text-xs text-zinc-600">Phone Number ID: {conn.phone_number_id}</span>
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
                                <div className="flex items-center gap-2 shrink-0">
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
                                    <button
                                        onClick={() => handleTest(conn.id)}
                                        disabled={actingOn === conn.id}
                                        className="px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-300 border border-zinc-700 hover:bg-zinc-800 transition-colors disabled:opacity-50"
                                    >
                                        {actingOn === conn.id ? 'Testing…' : 'Test Connection'}
                                    </button>
                                    <button
                                        onClick={() => handleDisconnect(conn.id)}
                                        disabled={actingOn === conn.id}
                                        className="px-3 py-1.5 rounded-lg text-xs font-medium text-rose-400 border border-rose-500/20 hover:bg-rose-500/10 transition-colors disabled:opacity-50"
                                    >
                                        Disconnect
                                    </button>
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
}
