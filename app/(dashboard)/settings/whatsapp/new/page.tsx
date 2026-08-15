"use client";

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, CheckCircle2, ChevronDown, ChevronRight } from 'lucide-react';
import { cn } from '@/components/ui/dashboard-components';
import { useToast } from '@/components/ui/toast';

type Purpose = 'GENERAL' | 'RECOVERY' | 'SUPPORT' | 'SALES';

const PURPOSES: { key: Purpose; label: string; hint: string }[] = [
    { key: 'GENERAL', label: 'General', hint: 'Default number — used whenever no task-specific number is set' },
    { key: 'RECOVERY', label: 'Recovery & Security', hint: 'Verification codes send from here' },
    { key: 'SUPPORT', label: 'Support', hint: 'Customer support conversations send from here' },
    { key: 'SALES', label: 'Sales', hint: 'Sales and lead conversations send from here' },
];

interface WhatsAppForm {
    display_name: string;
    purpose: Purpose;
    phone_number_id: string;
    waba_id: string;
    access_token: string;
}

const INITIAL_FORM: WhatsAppForm = {
    display_name: '',
    purpose: 'GENERAL',
    phone_number_id: '',
    waba_id: '',
    access_token: '',
};

function SetupWalkthrough({ webhookUrl, verifyToken }: { webhookUrl: string; verifyToken: string | null }) {
    const [open, setOpen] = useState(true);
    return (
        <div className="rounded-xl border border-zinc-800/50 bg-zinc-900/30 overflow-hidden">
            <button
                type="button"
                onClick={() => setOpen((v) => !v)}
                className="w-full flex items-center justify-between gap-2 px-4 py-3 text-sm font-medium text-zinc-200"
            >
                <span>How to get these values</span>
                {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
            </button>
            {open && (
                <ol className="flex flex-col gap-2.5 px-4 pb-4 text-xs text-zinc-400 list-decimal list-inside">
                    <li>Go to <span className="text-zinc-200">developers.facebook.com</span> → Create App → type <span className="text-zinc-200">Business</span> → add the <span className="text-zinc-200">WhatsApp</span> product.</li>
                    <li>Under WhatsApp → API Setup, copy the <span className="text-zinc-200">Phone Number ID</span> and generate a permanent access token (a temporary one from the quick-start also works for testing).</li>
                    <li>
                        Under WhatsApp → Configuration, set Callback URL to{' '}
                        <code className="px-1 py-0.5 rounded bg-zinc-950/60 text-zinc-300">{webhookUrl}</code>
                        {' '}and Verify Token to{' '}
                        {verifyToken ? (
                            <code className="px-1 py-0.5 rounded bg-zinc-950/60 text-zinc-300">{verifyToken}</code>
                        ) : (
                            <span className="text-amber-500">whatever you set WHATSAPP_WEBHOOK_VERIFY_TOKEN to in your environment</span>
                        )}
                        , then click Verify and Save.
                    </li>
                    <li>Subscribe to the <span className="text-zinc-200">messages</span> webhook field.</li>
                </ol>
            )}
        </div>
    );
}

export default function AddWhatsAppConnectionPage() {
    const [form, setForm] = useState<WhatsAppForm>(INITIAL_FORM);
    const [testing, setTesting] = useState(false);
    const [saving, setSaving] = useState(false);
    const [testResult, setTestResult] = useState<{ success: boolean; message: string } | null>(null);
    const [webhook, setWebhook] = useState<{ webhookUrl: string; verifyToken: string | null } | null>(null);
    const { showToast } = useToast();
    const router = useRouter();

    useEffect(() => {
        fetch('/api/settings/whatsapp-connections/webhook-status')
            .then((r) => r.json())
            .then((d) => setWebhook(d.data ? { webhookUrl: d.data.webhookUrl, verifyToken: d.data.verifyToken } : null))
            .catch(() => setWebhook(null));
    }, []);

    const setField = (field: keyof WhatsAppForm) => (e: React.ChangeEvent<HTMLInputElement>) => {
        setForm((prev) => ({ ...prev, [field]: e.target.value }));
        setTestResult(null);
    };

    const handleTest = async () => {
        setTesting(true);
        setTestResult(null);
        try {
            const res = await fetch('/api/settings/whatsapp-connections/test-token', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ phone_number_id: form.phone_number_id, access_token: form.access_token }),
            });
            const data = await res.json();
            if (!res.ok) {
                setTestResult({ success: false, message: data.error || 'Test failed' });
                return;
            }
            setTestResult(
                data.success
                    ? { success: true, message: `Connected — ${data.displayPhoneNumber ?? 'number verified'}.` }
                    : { success: false, message: data.error || 'Token rejected' }
            );
        } catch {
            setTestResult({ success: false, message: 'Network error reaching the test endpoint.' });
        } finally {
            setTesting(false);
        }
    };

    const handleSave = async (e: React.FormEvent) => {
        e.preventDefault();
        setSaving(true);
        try {
            const res = await fetch('/api/settings/whatsapp-connections', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(form),
            });
            const data = await res.json();
            if (!res.ok) {
                showToast(data.error || 'Failed to save connection', 'error');
                return;
            }
            showToast('Number saved and verified.', 'success');
            router.push('/settings/whatsapp');
        } catch {
            showToast('Network error while saving.', 'error');
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="flex flex-col gap-6 max-w-2xl">
            <div>
                <h2 className="text-xl font-bold tracking-tight">Add WhatsApp Number</h2>
                <p className="text-zinc-500 text-sm">Connect a Meta WhatsApp Business Cloud API number.</p>
            </div>

            {webhook && <SetupWalkthrough webhookUrl={webhook.webhookUrl} verifyToken={webhook.verifyToken} />}

            <div className="p-6 rounded-2xl border border-zinc-800/50 bg-zinc-900/30 flex flex-col gap-5">
                <form onSubmit={handleSave} className="flex flex-col gap-6">
                    <div className="grid grid-cols-2 gap-4">
                        <Field label="Display name" placeholder="Support" value={form.display_name} onChange={setField('display_name')} />
                        <Field label="WhatsApp Business Account ID (optional)" placeholder="123456789012345" value={form.waba_id} onChange={setField('waba_id')} />
                    </div>

                    <div className="flex flex-col gap-3">
                        <span className="text-xs font-bold uppercase tracking-widest text-zinc-500">Sends as</span>
                        <div className="grid grid-cols-2 gap-2">
                            {PURPOSES.map((p) => (
                                <button
                                    key={p.key}
                                    type="button"
                                    onClick={() => setForm((prev) => ({ ...prev, purpose: p.key }))}
                                    className={cn(
                                        'flex flex-col items-start gap-0.5 text-left px-3 py-2.5 rounded-xl border transition-colors',
                                        form.purpose === p.key
                                            ? 'border-emerald-500/40 bg-emerald-500/5'
                                            : 'border-zinc-800 hover:border-zinc-700'
                                    )}
                                >
                                    <span className={cn('text-sm font-medium', form.purpose === p.key ? 'text-emerald-400' : 'text-zinc-200')}>
                                        {p.label}
                                    </span>
                                    <span className="text-xs text-zinc-500">{p.hint}</span>
                                </button>
                            ))}
                        </div>
                        <p className="text-xs text-zinc-600">
                            Only one number can hold a given purpose — connecting this one as
                            {' '}{PURPOSES.find((p) => p.key === form.purpose)?.label.toLowerCase()} will take it away from
                            whichever number has it now.
                        </p>
                    </div>

                    <div className="flex flex-col gap-3">
                        <span className="text-xs font-bold uppercase tracking-widest text-zinc-500">Meta Cloud API Credentials</span>
                        <div className="grid grid-cols-1 gap-4">
                            <Field label="Phone Number ID" placeholder="109876543210987" value={form.phone_number_id} onChange={setField('phone_number_id')} required />
                            <Field label="Access Token" placeholder="EAAG..." type="password" value={form.access_token} onChange={setField('access_token')} required />
                        </div>
                    </div>

                    {testResult && (
                        <div
                            className={cn(
                                'flex items-center gap-2 px-3 py-2 rounded-lg text-xs',
                                testResult.success
                                    ? 'bg-emerald-500/10 border border-emerald-500/20 text-emerald-500'
                                    : 'bg-rose-500/10 border border-rose-500/20 text-rose-400'
                            )}
                        >
                            {testResult.success ? <CheckCircle2 size={14} /> : <AlertCircle size={14} />}
                            {testResult.message}
                        </div>
                    )}

                    <div className="flex gap-3">
                        <button
                            type="button"
                            onClick={handleTest}
                            disabled={testing || !form.phone_number_id || !form.access_token}
                            className="px-4 py-2 rounded-xl border border-zinc-700 text-zinc-300 font-medium text-sm hover:bg-zinc-800 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                            {testing ? 'Testing…' : 'Test Connection'}
                        </button>
                        <button
                            type="submit"
                            disabled={saving || !form.phone_number_id || !form.access_token}
                            className="px-4 py-2 rounded-xl bg-zinc-50 text-zinc-950 font-bold text-sm hover:bg-zinc-200 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                            {saving ? 'Saving…' : 'Save Number'}
                        </button>
                    </div>
                    <p className="text-xs text-zinc-600">
                        Saving tests the connection against Meta's Graph API first — it&apos;s refused if the credentials don&apos;t actually work.
                    </p>
                </form>
            </div>
        </div>
    );
}

function Field({
    label,
    placeholder,
    type = 'text',
    value,
    onChange,
    required,
}: {
    label: string;
    placeholder: string;
    type?: string;
    value: string;
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
    required?: boolean;
}) {
    return (
        <div className="flex flex-col gap-1.5">
            <label className="text-xs text-zinc-500">{label}</label>
            <input
                type={type}
                placeholder={placeholder}
                value={value}
                onChange={onChange}
                required={required}
                autoComplete="off"
                className="bg-zinc-950/50 border border-zinc-800 rounded-lg px-3 py-2 text-sm text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            />
        </div>
    );
}
