"use client";

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, CheckCircle2 } from 'lucide-react';
import { cn } from '@/components/ui/dashboard-components';
import { useToast } from '@/components/ui/toast';

type Provider = 'GOOGLE' | 'MICROSOFT' | 'IMAP_SMTP';

const PROVIDERS: { key: Provider; label: string }[] = [
    { key: 'GOOGLE', label: 'Google Workspace / Gmail' },
    { key: 'MICROSOFT', label: 'Microsoft 365 / Outlook' },
    { key: 'IMAP_SMTP', label: 'IMAP / SMTP' },
];

function NotConfiguredNotice() {
    return (
        <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-500 text-xs">
            <AlertCircle size={14} />
            Not implemented yet — Google OAuth needs a cloud app registration before this can connect.
        </div>
    );
}

type Purpose = 'GENERAL' | 'RECOVERY' | 'SUPPORT' | 'SALES' | 'INFO';

const PURPOSES: { key: Purpose; label: string; hint: string }[] = [
    { key: 'GENERAL', label: 'General', hint: 'Default mailbox — used whenever no task-specific mailbox is set' },
    { key: 'RECOVERY', label: 'Recovery & Security', hint: 'Password resets and account verification codes send from here' },
    { key: 'SUPPORT', label: 'Support', hint: 'Customer support conversations send from here' },
    { key: 'INFO', label: 'Info', hint: 'General information inquiries send from here' },
    { key: 'SALES', label: 'Sales', hint: 'Sales and lead conversations send from here' },
];

interface ImapForm {
    email_address: string;
    display_name: string;
    purpose: Purpose;
    imap_host: string;
    imap_port: string;
    imap_encryption: string;
    imap_username: string;
    imap_password: string;
    smtp_host: string;
    smtp_port: string;
    smtp_encryption: string;
    smtp_username: string;
    smtp_password: string;
}

const INITIAL_FORM: ImapForm = {
    email_address: '',
    display_name: '',
    purpose: 'GENERAL',
    imap_host: '',
    imap_port: '993',
    imap_encryption: 'SSL/TLS',
    imap_username: '',
    imap_password: '',
    smtp_host: '',
    smtp_port: '465',
    smtp_encryption: 'SSL/TLS',
    smtp_username: '',
    smtp_password: '',
};

export default function AddEmailConnectionPage() {
    const [provider, setProvider] = useState<Provider>('IMAP_SMTP');
    const [form, setForm] = useState<ImapForm>(INITIAL_FORM);
    const [testing, setTesting] = useState(false);
    const [saving, setSaving] = useState(false);
    const [testResult, setTestResult] = useState<{ success: boolean; message: string } | null>(null);
    const [msEmailAddress, setMsEmailAddress] = useState('');
    const [msDisplayName, setMsDisplayName] = useState('');
    const [msPurpose, setMsPurpose] = useState<Purpose>('GENERAL');
    const [msSaving, setMsSaving] = useState(false);
    const { showToast } = useToast();
    const router = useRouter();

    const notConnected = () =>
        showToast('Not connected — Google OAuth is not set up yet.', 'error');

    const handleMsSave = async () => {
        setMsSaving(true);
        try {
            const res = await fetch('/api/settings/email-connections', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    auth_type: 'MS_GRAPH_APP',
                    email_address: msEmailAddress,
                    display_name: msDisplayName || undefined,
                    purpose: msPurpose,
                }),
            });
            const data = await res.json();
            if (!res.ok) {
                showToast(data.error || 'Failed to connect shared mailbox', 'error');
                return;
            }
            showToast('Shared mailbox connected.', 'success');
            router.push('/settings/email');
        } catch {
            showToast('Network error while saving.', 'error');
        } finally {
            setMsSaving(false);
        }
    };

    const setField = (field: keyof ImapForm) => (e: React.ChangeEvent<HTMLInputElement>) => {
        setForm((prev) => ({ ...prev, [field]: e.target.value }));
        setTestResult(null);
    };

    const handleTest = async () => {
        setTesting(true);
        setTestResult(null);
        try {
            const res = await fetch('/api/settings/email-connections/test-imap', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    host: form.imap_host,
                    port: Number(form.imap_port),
                    username: form.imap_username,
                    password: form.imap_password,
                }),
            });
            const data = await res.json();
            if (!res.ok) {
                setTestResult({ success: false, message: data.error || 'Test failed' });
                return;
            }
            setTestResult(
                data.success
                    ? { success: true, message: 'Connected successfully.' }
                    : { success: false, message: data.error || 'Login rejected' }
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
            const res = await fetch('/api/settings/email-connections', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(form),
            });
            const data = await res.json();
            if (!res.ok) {
                showToast(data.error || 'Failed to save connection', 'error');
                return;
            }
            showToast('Connection saved and verified.', 'success');
            router.push('/settings/email');
        } catch {
            showToast('Network error while saving.', 'error');
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="flex flex-col gap-6 max-w-2xl">
            <div>
                <h2 className="text-xl font-bold tracking-tight">Add Email Connection</h2>
                <p className="text-zinc-500 text-sm">Choose a provider to connect a mailbox.</p>
            </div>

            <div className="flex bg-zinc-900 p-1 rounded-xl border border-zinc-800 w-fit">
                {PROVIDERS.map((p) => (
                    <button
                        key={p.key}
                        onClick={() => setProvider(p.key)}
                        className={cn(
                            'px-4 py-2 rounded-lg text-sm font-medium transition-all',
                            provider === p.key ? 'bg-zinc-800 text-zinc-50' : 'text-zinc-500 hover:text-zinc-300'
                        )}
                    >
                        {p.label}
                    </button>
                ))}
            </div>

            <div className="p-6 rounded-2xl border border-zinc-800/50 bg-zinc-900/30 flex flex-col gap-5">
                {provider === 'GOOGLE' && (
                    <div className="flex flex-col gap-4 items-start">
                        <p className="text-sm text-zinc-400">
                            Sign in with a Google Workspace account to connect its mailbox.
                        </p>
                        <NotConfiguredNotice />
                        <button
                            onClick={notConnected}
                            className="px-4 py-2 rounded-xl bg-zinc-50 text-zinc-950 font-bold text-sm hover:bg-zinc-200 transition-colors"
                        >
                            Connect with Google
                        </button>
                    </div>
                )}

                {provider === 'MICROSOFT' && (
                    <div className="flex flex-col gap-5">
                        <p className="text-sm text-zinc-400">
                            Connect a Microsoft 365 shared mailbox (e.g. support@yourcompany.com) —
                            no password needed, this uses your organization&apos;s{' '}
                            <a href="/settings/email/microsoft" className="text-emerald-400 hover:underline">
                                Microsoft App Registration
                            </a>.
                        </p>

                        <Field label="Mailbox email address" placeholder="support@aitsun.in" type="email" value={msEmailAddress} onChange={(e) => setMsEmailAddress(e.target.value)} required />
                        <Field label="Display name (optional)" placeholder="Support" value={msDisplayName} onChange={(e) => setMsDisplayName(e.target.value)} />

                        <div className="flex flex-col gap-3">
                            <span className="text-xs font-bold uppercase tracking-widest text-zinc-500">Sends as</span>
                            <div className="grid grid-cols-2 gap-2">
                                {PURPOSES.map((p) => (
                                    <button
                                        key={p.key}
                                        type="button"
                                        onClick={() => setMsPurpose(p.key)}
                                        className={cn(
                                            'flex flex-col items-start gap-0.5 text-left px-3 py-2.5 rounded-xl border transition-colors',
                                            msPurpose === p.key
                                                ? 'border-emerald-500/40 bg-emerald-500/5'
                                                : 'border-zinc-800 hover:border-zinc-700'
                                        )}
                                    >
                                        <span className={cn('text-sm font-medium', msPurpose === p.key ? 'text-emerald-400' : 'text-zinc-200')}>
                                            {p.label}
                                        </span>
                                        <span className="text-xs text-zinc-500">{p.hint}</span>
                                    </button>
                                ))}
                            </div>
                        </div>

                        <button
                            onClick={handleMsSave}
                            disabled={msSaving || !msEmailAddress}
                            className="self-start px-4 py-2 rounded-xl bg-zinc-50 text-zinc-950 font-bold text-sm hover:bg-zinc-200 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                            {msSaving ? 'Connecting…' : 'Connect Shared Mailbox'}
                        </button>
                        <p className="text-xs text-zinc-600">
                            This is refused if your organization hasn&apos;t configured a working
                            Microsoft App Registration yet.
                        </p>
                    </div>
                )}

                {provider === 'IMAP_SMTP' && (
                    <form onSubmit={handleSave} className="flex flex-col gap-6">
                        <div className="grid grid-cols-2 gap-4">
                            <Field label="Email address" placeholder="billing@company.com" type="email" value={form.email_address} onChange={setField('email_address')} required />
                            <Field label="Display name" placeholder="Billing" value={form.display_name} onChange={setField('display_name')} />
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
                                Only one mailbox can hold a given purpose — connecting this one as
                                {' '}{PURPOSES.find((p) => p.key === form.purpose)?.label.toLowerCase()} will take it away from
                                whichever mailbox has it now.
                            </p>
                        </div>

                        <div className="flex flex-col gap-3">
                            <span className="text-xs font-bold uppercase tracking-widest text-zinc-500">Incoming Mail (IMAP)</span>
                            <div className="grid grid-cols-2 gap-4">
                                <Field label="IMAP host" placeholder="imap.example.com" value={form.imap_host} onChange={setField('imap_host')} required />
                                <Field label="Port" placeholder="993" value={form.imap_port} onChange={setField('imap_port')} required />
                                <Field label="Encryption" placeholder="SSL/TLS" value={form.imap_encryption} onChange={setField('imap_encryption')} />
                                <Field label="Username" placeholder="billing@company.com" value={form.imap_username} onChange={setField('imap_username')} required />
                                <Field label="Password" placeholder="••••••••" type="password" value={form.imap_password} onChange={setField('imap_password')} required />
                            </div>
                        </div>

                        <div className="flex flex-col gap-3">
                            <span className="text-xs font-bold uppercase tracking-widest text-zinc-500">Outgoing Mail (SMTP)</span>
                            <div className="grid grid-cols-2 gap-4">
                                <Field label="SMTP host" placeholder="smtp.example.com (defaults to IMAP host)" value={form.smtp_host} onChange={setField('smtp_host')} />
                                <Field label="Port" placeholder="465" value={form.smtp_port} onChange={setField('smtp_port')} />
                                <Field label="Encryption" placeholder="SSL/TLS" value={form.smtp_encryption} onChange={setField('smtp_encryption')} />
                                <Field label="Username" placeholder="defaults to IMAP username" value={form.smtp_username} onChange={setField('smtp_username')} />
                                <Field label="Password" placeholder="defaults to IMAP password" type="password" value={form.smtp_password} onChange={setField('smtp_password')} />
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
                                disabled={testing || !form.imap_host || !form.imap_username || !form.imap_password}
                                className="px-4 py-2 rounded-xl border border-zinc-700 text-zinc-300 font-medium text-sm hover:bg-zinc-800 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                                {testing ? 'Testing…' : 'Test Connection'}
                            </button>
                            <button
                                type="submit"
                                disabled={saving || !form.email_address || !form.imap_host || !form.imap_username || !form.imap_password}
                                className="px-4 py-2 rounded-xl bg-zinc-50 text-zinc-950 font-bold text-sm hover:bg-zinc-200 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                                {saving ? 'Saving…' : 'Save Connection'}
                            </button>
                        </div>
                        <p className="text-xs text-zinc-600">
                            Saving tests the connection first — it&apos;s refused if the credentials don&apos;t actually work.
                        </p>
                    </form>
                )}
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
