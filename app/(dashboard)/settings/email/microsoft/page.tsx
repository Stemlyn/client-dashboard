"use client";

import { useEffect, useState, useCallback } from 'react';
import { CloudCog, CheckCircle2, RefreshCw, XCircle } from 'lucide-react';
import { useToast } from '@/components/ui/toast';

interface RegistrationSummary {
    id: string;
    azure_tenant_id: string;
    client_id: string;
    status: 'PENDING' | 'VERIFIED' | 'ERROR';
    last_error: string | null;
    last_verified_at: string | null;
}

const STATUS_META: Record<RegistrationSummary['status'], { icon: React.ElementType; label: string; color: string }> = {
    VERIFIED: { icon: CheckCircle2, label: 'Verified', color: 'text-emerald-400' },
    ERROR: { icon: XCircle, label: 'Connection Failed', color: 'text-rose-400' },
    PENDING: { icon: RefreshCw, label: 'Not tested yet', color: 'text-amber-500' },
};

function Field({
    label, placeholder, type = 'text', value, onChange,
}: {
    label: string;
    placeholder: string;
    type?: string;
    value: string;
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
}) {
    return (
        <div className="flex flex-col gap-1.5">
            <label className="text-xs text-zinc-500">{label}</label>
            <input
                type={type}
                placeholder={placeholder}
                value={value}
                onChange={onChange}
                autoComplete="off"
                className="px-3 py-2 rounded-lg bg-zinc-900/50 border border-zinc-800 text-sm text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            />
        </div>
    );
}

export default function MicrosoftAppRegistrationSettingsPage() {
    const [registration, setRegistration] = useState<RegistrationSummary | null | undefined>(undefined);
    const [azureTenantId, setAzureTenantId] = useState('');
    const [clientId, setClientId] = useState('');
    const [clientSecret, setClientSecret] = useState('');
    const [saving, setSaving] = useState(false);
    const [testing, setTesting] = useState(false);
    const { showToast } = useToast();

    const load = useCallback(() => {
        fetch('/api/settings/microsoft-app-registration')
            .then((r) => r.json())
            .then((body) => {
                setRegistration(body.data ?? null);
                if (body.data) {
                    setAzureTenantId(body.data.azure_tenant_id);
                    setClientId(body.data.client_id);
                }
            })
            .catch(() => showToast('Failed to load Microsoft App Registration.', 'error'));
    }, [showToast]);

    useEffect(() => {
        load();
    }, [load]);

    const canSave = azureTenantId.trim().length > 0 && clientId.trim().length > 0 && (clientSecret.trim().length > 0 || registration);

    const handleSave = async () => {
        if (!canSave) return;
        setSaving(true);
        try {
            const res = await fetch('/api/settings/microsoft-app-registration', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    azure_tenant_id: azureTenantId,
                    client_id: clientId,
                    client_secret: clientSecret,
                }),
            });
            const body = await res.json();
            if (!res.ok) {
                showToast(body.error || 'Failed to save app registration.', 'error');
                return;
            }
            showToast('App registration saved — run Test Connection to verify it.', 'success');
            setClientSecret('');
            load();
        } catch {
            showToast('Network error while saving.', 'error');
        } finally {
            setSaving(false);
        }
    };

    const handleTest = async () => {
        setTesting(true);
        try {
            const res = await fetch('/api/settings/microsoft-app-registration/test', { method: 'POST' });
            const body = await res.json();
            if (!res.ok) {
                showToast('Test failed to run.', 'error');
                return;
            }
            showToast(
                body.data.healthy ? 'Connected to Microsoft Graph successfully.' : (body.data.error || 'Connection failed.'),
                body.data.healthy ? 'success' : 'error'
            );
            load();
        } catch {
            showToast('Network error while testing.', 'error');
        } finally {
            setTesting(false);
        }
    };

    return (
        <div className="flex flex-col gap-6 max-w-2xl">
            <div>
                <h2 className="text-xl font-bold tracking-tight">Microsoft 365 App Registration</h2>
                <p className="text-zinc-500 text-sm">
                    One tenant-wide Azure AD app registration, used to connect Microsoft 365
                    shared mailboxes (support@, info@, etc.) — mailboxes with no login of
                    their own. Requires an Azure AD admin at your organization to register
                    an app and grant admin consent for application-level Mail.Read and
                    Mail.Send permissions before this can connect.
                </p>
            </div>

            {registration === undefined ? (
                <div className="text-sm text-zinc-500 py-8 text-center">Loading…</div>
            ) : (
                <div className="flex flex-col gap-3">
                    {registration && (
                        <div className="flex items-center justify-between gap-4 p-4 rounded-xl border border-zinc-800/50 bg-zinc-900/30">
                            <div className="flex flex-col gap-0.5">
                                <div className="flex items-center gap-2">
                                    {(() => {
                                        const meta = STATUS_META[registration.status];
                                        const Icon = meta.icon;
                                        return (
                                            <span className={`flex items-center gap-1 text-xs font-medium ${meta.color}`}>
                                                <Icon size={12} /> {meta.label}
                                            </span>
                                        );
                                    })()}
                                </div>
                                <span className="text-xs text-zinc-500">
                                    Client ID: {registration.client_id}
                                </span>
                                {registration.last_error && (
                                    <span className="text-xs text-rose-400">{registration.last_error}</span>
                                )}
                            </div>
                            <button
                                onClick={handleTest}
                                disabled={testing}
                                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-300 border border-zinc-700 hover:bg-zinc-800 active:scale-[0.97] transition-all duration-150 disabled:opacity-50"
                            >
                                <RefreshCw size={12} className={testing ? 'animate-spin' : ''} />
                                Test Connection
                            </button>
                        </div>
                    )}

                    {!registration && (
                        <div className="flex flex-col items-center justify-center gap-3 py-16 border border-dashed border-zinc-800/50 rounded-2xl text-zinc-600">
                            <CloudCog size={28} />
                            <span className="text-sm">No Microsoft App Registration configured yet.</span>
                        </div>
                    )}

                    <div className="flex flex-col gap-3 p-4 rounded-xl border border-zinc-800/50 bg-zinc-900/30">
                        <Field label="Azure Tenant ID" placeholder="00000000-0000-0000-0000-000000000000" value={azureTenantId} onChange={(e) => setAzureTenantId(e.target.value)} />
                        <Field label="Client ID (Application ID)" placeholder="00000000-0000-0000-0000-000000000000" value={clientId} onChange={(e) => setClientId(e.target.value)} />
                        <Field
                            label={registration ? 'Client Secret (leave blank to keep the saved one)' : 'Client Secret'}
                            placeholder="Client secret value"
                            type="password"
                            value={clientSecret}
                            onChange={(e) => setClientSecret(e.target.value)}
                        />
                        <button
                            onClick={handleSave}
                            disabled={saving || !canSave}
                            className="self-start px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 active:scale-[0.97] text-black font-bold text-sm transition-all duration-150 disabled:opacity-50"
                        >
                            {saving ? 'Saving…' : registration ? 'Save Changes' : 'Save'}
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
}
