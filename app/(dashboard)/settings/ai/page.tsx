"use client";

import { useEffect, useState, useCallback, useMemo } from 'react';
import { Cpu, CheckCircle2, RefreshCw, Trash2 } from 'lucide-react';
import { cn } from '@/components/ui/dashboard-components';
import { useToast } from '@/components/ui/toast';
import { ConfirmationDialog } from '@/components/dialogs/confirm-dialog';

interface AiProviderConfigSummary {
    id: string;
    provider_name: string;
    api_host: string | null;
    model_name: string | null;
    is_active: boolean;
}

const PROVIDER_OPTIONS = [
    { value: 'mock', label: 'Mock (development)', needsKey: false, needsHost: false },
    { value: 'ollama', label: 'Ollama (self-hosted)', needsKey: false, needsHost: true },
    { value: 'gemini', label: 'Google Gemini', needsKey: true, needsHost: false },
    { value: 'groq', label: 'Groq Cloud', needsKey: true, needsHost: false },
] as const;

function providerLabel(name: string): string {
    return PROVIDER_OPTIONS.find((p) => p.value === name)?.label ?? name;
}

function Field({
    label,
    placeholder,
    type = 'text',
    value,
    onChange,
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

export default function AiProviderSettingsPage() {
    const [configs, setConfigs] = useState<AiProviderConfigSummary[] | null>(null);
    const [adding, setAdding] = useState(false);
    const [newProvider, setNewProvider] = useState<string>('mock');
    const [newApiKey, setNewApiKey] = useState('');
    const [newHost, setNewHost] = useState('');
    const [newModel, setNewModel] = useState('');
    const [saving, setSaving] = useState(false);
    const [actingOn, setActingOn] = useState<string | null>(null);
    const [removeTarget, setRemoveTarget] = useState<AiProviderConfigSummary | null>(null);
    const [removing, setRemoving] = useState(false);
    const { showToast } = useToast();

    const loadConfigs = useCallback(() => {
        fetch('/api/settings/ai-providers')
            .then((r) => r.json())
            .then((body) => setConfigs(body.data || []))
            .catch(() => showToast('Failed to load AI providers.', 'error'));
    }, [showToast]);

    useEffect(() => {
        loadConfigs();
    }, [loadConfigs]);

    const selectedOption = PROVIDER_OPTIONS.find((p) => p.value === newProvider);
    const existingConfigForSelection = useMemo(
        () => configs?.find((c) => c.provider_name === newProvider) ?? null,
        [configs, newProvider]
    );

    const openAddForm = () => {
        setNewProvider('mock');
        setNewApiKey('');
        setNewHost('');
        setNewModel('');
        setAdding(true);
    };

    const handleProviderChange = (value: string) => {
        setNewProvider(value);
        const existing = configs?.find((c) => c.provider_name === value) ?? null;
        setNewHost(existing?.api_host ?? '');
        setNewModel(existing?.model_name ?? '');
        setNewApiKey('');
    };

    const canSave =
        !(selectedOption?.needsHost && !newHost.trim()) &&
        !(selectedOption?.needsKey && !newApiKey.trim() && !existingConfigForSelection);

    const handleSave = async () => {
        if (!canSave) return;
        setSaving(true);
        try {
            const res = await fetch('/api/settings/ai-providers', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    provider_name: newProvider,
                    api_key: newApiKey || undefined,
                    api_host: newHost || undefined,
                    model_name: newModel || undefined,
                }),
            });
            const body = await res.json();
            if (!res.ok) {
                showToast(body.error || 'Failed to save provider.', 'error');
                return;
            }
            showToast('Provider saved.', 'success');
            setAdding(false);
            setNewApiKey('');
            setNewHost('');
            setNewModel('');
            loadConfigs();
        } catch {
            showToast('Network error while saving provider.', 'error');
        } finally {
            setSaving(false);
        }
    };

    const handleActivate = async (id: string) => {
        setActingOn(id);
        try {
            const res = await fetch(`/api/settings/ai-providers/${id}/activate`, { method: 'POST' });
            if (!res.ok) {
                showToast('Failed to activate provider.', 'error');
                return;
            }
            loadConfigs();
        } catch {
            showToast('Network error while activating provider.', 'error');
        } finally {
            setActingOn(null);
        }
    };

    const handleTest = async (id: string) => {
        setActingOn(id);
        try {
            const res = await fetch(`/api/settings/ai-providers/${id}/test`, { method: 'POST' });
            const body = await res.json();
            if (!res.ok) {
                showToast('Test failed to run.', 'error');
                return;
            }
            showToast(
                body.data.healthy ? 'Provider is reachable.' : 'Provider did not respond.',
                body.data.healthy ? 'success' : 'error'
            );
        } catch {
            showToast('Network error while testing provider.', 'error');
        } finally {
            setActingOn(null);
        }
    };

    const handleRemove = async () => {
        if (!removeTarget) return;
        setRemoving(true);
        try {
            const res = await fetch(`/api/settings/ai-providers/${removeTarget.id}`, { method: 'DELETE' });
            if (!res.ok) {
                showToast('Failed to remove provider.', 'error');
                return;
            }
            showToast('Provider removed.', 'success');
            setRemoveTarget(null);
            loadConfigs();
        } catch {
            showToast('Network error while removing provider.', 'error');
        } finally {
            setRemoving(false);
        }
    };

    return (
        <div className="flex flex-col gap-6">
            <div>
                <h2 className="text-xl font-bold tracking-tight">AI Provider</h2>
                <p className="text-zinc-500 text-sm">
                    Choose what powers classification and AI responses. Nothing is required — with no
                    active provider, the system falls back to routing everything to a human.
                </p>
            </div>

            {configs === null ? (
                <div className="text-sm text-zinc-500 py-8 text-center">Loading…</div>
            ) : (
                <div className="flex flex-col gap-3">
                    {configs.length === 0 && !adding && (
                        <div className="flex flex-col items-center justify-center gap-3 py-16 border border-dashed border-zinc-800/50 rounded-2xl text-zinc-600">
                            <Cpu size={28} />
                            <span className="text-sm">No AI provider configured yet — everything routes to a human.</span>
                        </div>
                    )}

                    {configs.map((config) => (
                        <div
                            key={config.id}
                            className="flex items-center justify-between gap-4 p-4 rounded-xl border border-zinc-800/50 bg-zinc-900/30"
                        >
                            <div className="flex flex-col gap-0.5">
                                <div className="flex items-center gap-2">
                                    <span className="text-sm font-medium text-zinc-100">
                                        {providerLabel(config.provider_name)}
                                    </span>
                                    {config.is_active && (
                                        <span className="flex items-center gap-1 text-[10px] uppercase tracking-wide text-emerald-400 bg-emerald-500/10 px-1.5 py-0.5 rounded">
                                            <CheckCircle2 size={10} /> Active
                                        </span>
                                    )}
                                </div>
                                <span className="text-xs text-zinc-500">
                                    {config.model_name || 'default model'}
                                    {config.api_host ? ` · ${config.api_host}` : ''}
                                </span>
                            </div>
                            <div className="flex items-center gap-2">
                                <button
                                    onClick={() => handleTest(config.id)}
                                    disabled={actingOn === config.id}
                                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-300 border border-zinc-700 hover:bg-zinc-800 active:scale-[0.97] transition-all duration-150 disabled:opacity-50"
                                >
                                    <RefreshCw size={12} className={actingOn === config.id ? 'animate-spin' : ''} />
                                    Test
                                </button>
                                {!config.is_active && (
                                    <button
                                        onClick={() => handleActivate(config.id)}
                                        disabled={actingOn === config.id}
                                        className="px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-500 hover:bg-emerald-600 text-black active:scale-[0.97] transition-all duration-150 disabled:opacity-50"
                                    >
                                        Activate
                                    </button>
                                )}
                                <button
                                    onClick={() => setRemoveTarget(config)}
                                    disabled={actingOn === config.id}
                                    className="p-1.5 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 active:scale-[0.97] transition-all duration-150 disabled:opacity-50"
                                    aria-label={`Remove ${providerLabel(config.provider_name)}`}
                                >
                                    <Trash2 size={14} />
                                </button>
                            </div>
                        </div>
                    ))}

                    {adding ? (
                        <div className="flex flex-col gap-3 p-4 rounded-xl border border-zinc-800/50 bg-zinc-900/30">
                            <div className="flex flex-col gap-1.5">
                                <label className="text-xs text-zinc-500">Provider</label>
                                <select
                                    value={newProvider}
                                    onChange={(e) => handleProviderChange(e.target.value)}
                                    className="w-fit px-3 py-2 rounded-lg bg-zinc-900/50 border border-zinc-800 text-sm text-zinc-200"
                                >
                                    {PROVIDER_OPTIONS.map((option) => (
                                        <option key={option.value} value={option.value}>{option.label}</option>
                                    ))}
                                </select>
                            </div>
                            {selectedOption?.needsHost && (
                                <Field
                                    label="Host"
                                    placeholder="http://localhost:11434"
                                    value={newHost}
                                    onChange={(e) => setNewHost(e.target.value)}
                                />
                            )}
                            {selectedOption?.needsKey && (
                                <Field
                                    label={existingConfigForSelection ? 'API key (leave blank to keep the saved one)' : 'API key'}
                                    placeholder="API key"
                                    type="password"
                                    value={newApiKey}
                                    onChange={(e) => setNewApiKey(e.target.value)}
                                />
                            )}
                            <Field
                                label="Model override (optional)"
                                placeholder="Leave blank to use the default"
                                value={newModel}
                                onChange={(e) => setNewModel(e.target.value)}
                            />
                            <div className="flex items-center gap-2">
                                <button
                                    onClick={handleSave}
                                    disabled={saving || !canSave}
                                    className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 active:scale-[0.97] text-black font-bold text-sm transition-all duration-150 disabled:opacity-50"
                                >
                                    {saving ? 'Saving…' : 'Save'}
                                </button>
                                <button
                                    onClick={() => setAdding(false)}
                                    disabled={saving}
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
                            Add Provider
                        </button>
                    )}
                </div>
            )}

            <ConfirmationDialog
                isOpen={removeTarget !== null}
                onClose={() => setRemoveTarget(null)}
                onConfirm={handleRemove}
                title="Remove this AI provider?"
                description={`This permanently deletes the saved ${removeTarget ? providerLabel(removeTarget.provider_name) : 'provider'} configuration, including its API key. This can't be undone.${removeTarget?.is_active ? ' It is currently active — removing it means the system falls back to routing everything to a human.' : ''}`}
                confirmLabel="Remove"
                variant="danger"
                isLoading={removing}
            />
        </div>
    );
}
