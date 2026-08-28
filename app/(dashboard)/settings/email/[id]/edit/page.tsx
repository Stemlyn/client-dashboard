"use client";

import { use, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, AlertCircle, CheckCircle2 } from 'lucide-react';
import { cn } from '@/components/ui/dashboard-components';
import { useToast } from '@/components/ui/toast';

type Purpose = 'GENERAL' | 'RECOVERY' | 'SUPPORT' | 'SALES' | 'INFO';

const PURPOSES: { key: Purpose; label: string; hint: string }[] = [
    { key: 'GENERAL', label: 'General', hint: 'Default mailbox — used whenever no task-specific mailbox is set' },
    { key: 'RECOVERY', label: 'Recovery & Security', hint: 'Password resets and account verification codes send from here' },
    { key: 'SUPPORT', label: 'Support', hint: 'Customer support conversations send from here' },
    { key: 'INFO', label: 'Info', hint: 'General information inquiries send from here' },
    { key: 'SALES', label: 'Sales', hint: 'Sales and lead conversations send from here' },
];

interface EditForm {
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

export default function EditEmailConnectionPage({ params }: { params: Promise<{ id: string }> }) {
    const { id } = use(params);
    const router = useRouter();
    const { showToast } = useToast();

    const [form, setForm] = useState<EditForm | null>(null);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [testing, setTesting] = useState(false);
    const [saving, setSaving] = useState(false);
    const [testResult, setTestResult] = useState<{ success: boolean; message: string } | null>(null);

    useEffect(() => {
        (async () => {
            try {
                const res = await fetch(`/api/settings/email-connections/${id}`);
                const data = await res.json();
                if (!res.ok) {
                    setLoadError(data.error || 'Connection not found');
                    return;
                }
                const c = data.data;
                setForm({
                    email_address: c.email_address,
                    display_name: c.display_name ?? '',
                    purpose: (c.purpose ?? 'GENERAL') as Purpose,
                    imap_host: c.imap_host,
                    imap_port: String(c.imap_port),
                    imap_encryption: c.imap_encryption,
                    imap_username: c.imap_username,
                    imap_password: '',
                    smtp_host: c.smtp_host,
                    smtp_port: String(c.smtp_port),
                    smtp_encryption: c.smtp_encryption,
                    smtp_username: c.smtp_username,
                    smtp_password: '',
                });
            } catch {
                setLoadError('Network error while loading this connection.');
            }
        })();
    }, [id]);

    const setField = (field: keyof EditForm) => (e: React.ChangeEvent<HTMLInputElement>) => {
        setForm((prev) => (prev ? { ...prev, [field]: e.target.value } : prev));
        setTestResult(null);
    };

    const handleTest = async () => {
        if (!form) return;
        setTesting(true);
        setTestResult(null);
        try {
            // A new password was typed — test the proposed credentials
            // before they're saved. Otherwise nothing secret changed, so
            // re-test the connection using what's already stored.
            if (form.imap_password) {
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
            } else {
                const res = await fetch(`/api/settings/email-connections/${id}/test`, { method: 'POST' });
                const data = await res.json();
                setTestResult(
                    data.success
                        ? { success: true, message: 'Connected successfully with the saved password.' }
                        : { success: false, message: data.data?.last_error || 'Login rejected' }
                );
            }
        } catch {
            setTestResult({ success: false, message: 'Network error reaching the test endpoint.' });
        } finally {
            setTesting(false);
        }
    };

    const handleSave = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!form) return;
        setSaving(true);
        try {
            const body: Record<string, unknown> = {
                email_address: form.email_address,
                display_name: form.display_name,
                purpose: form.purpose,
                imap_host: form.imap_host,
                imap_port: form.imap_port,
                imap_encryption: form.imap_encryption,
                imap_username: form.imap_username,
                smtp_host: form.smtp_host,
                smtp_port: form.smtp_port,
                smtp_encryption: form.smtp_encryption,
                smtp_username: form.smtp_username,
            };
            // Blank password fields mean "keep the current one" — only send
            // them when the user actually typed a replacement.
            if (form.imap_password) body.imap_password = form.imap_password;
            if (form.smtp_password) body.smtp_password = form.smtp_password;

            const res = await fetch(`/api/settings/email-connections/${id}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
            });
            const data = await res.json();
            if (!res.ok) {
                showToast(data.error || 'Failed to save changes', 'error');
                return;
            }
            showToast('Connection updated.', 'success');
            router.push('/settings/email');
        } catch {
            showToast('Network error while saving.', 'error');
        } finally {
            setSaving(false);
        }
    };

    if (loadError) {
        return (
            <div className="flex flex-col gap-4 max-w-2xl">
                <Link href="/settings/email" className="flex items-center gap-1.5 text-sm text-zinc-500 hover:text-zinc-300 w-fit">
                    <ArrowLeft size={14} /> Back to connections
                </Link>
                <p className="text-sm text-rose-400">{loadError}</p>
            </div>
        );
    }

    if (!form) {
        return <div className="text-sm text-zinc-500 py-8 text-center">Loading…</div>;
    }

    return (
        <div className="flex flex-col gap-6 max-w-2xl">
            <div className="flex flex-col gap-2">
                <Link href="/settings/email" className="flex items-center gap-1.5 text-sm text-zinc-500 hover:text-zinc-300 w-fit">
                    <ArrowLeft size={14} /> Back to connections
                </Link>
                <div>
                    <h2 className="text-xl font-bold tracking-tight">Edit Email Connection</h2>
                    <p className="text-zinc-500 text-sm">Update this mailbox&apos;s settings.</p>
                </div>
            </div>

            <div className="p-6 rounded-2xl border border-zinc-800/50 bg-zinc-900/30 flex flex-col gap-5">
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
                                    onClick={() => setForm((prev) => (prev ? { ...prev, purpose: p.key } : prev))}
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
                    </div>

                    <div className="flex flex-col gap-3">
                        <span className="text-xs font-bold uppercase tracking-widest text-zinc-500">Incoming Mail (IMAP)</span>
                        <div className="grid grid-cols-2 gap-4">
                            <Field label="IMAP host" placeholder="imap.example.com" value={form.imap_host} onChange={setField('imap_host')} required />
                            <Field label="Port" placeholder="993" value={form.imap_port} onChange={setField('imap_port')} required />
                            <Field label="Encryption" placeholder="SSL/TLS" value={form.imap_encryption} onChange={setField('imap_encryption')} />
                            <Field label="Username" placeholder="billing@company.com" value={form.imap_username} onChange={setField('imap_username')} required />
                            <Field label="Password" placeholder="Leave blank to keep current password" type="password" value={form.imap_password} onChange={setField('imap_password')} />
                        </div>
                    </div>

                    <div className="flex flex-col gap-3">
                        <span className="text-xs font-bold uppercase tracking-widest text-zinc-500">Outgoing Mail (SMTP)</span>
                        <div className="grid grid-cols-2 gap-4">
                            <Field label="SMTP host" placeholder="smtp.example.com" value={form.smtp_host} onChange={setField('smtp_host')} />
                            <Field label="Port" placeholder="465" value={form.smtp_port} onChange={setField('smtp_port')} />
                            <Field label="Encryption" placeholder="SSL/TLS" value={form.smtp_encryption} onChange={setField('smtp_encryption')} />
                            <Field label="Username" placeholder="defaults to IMAP username" value={form.smtp_username} onChange={setField('smtp_username')} />
                            <Field label="Password" placeholder="Leave blank to keep current password" type="password" value={form.smtp_password} onChange={setField('smtp_password')} />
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
                            disabled={testing || !form.imap_host || !form.imap_username}
                            className="px-4 py-2 rounded-xl border border-zinc-700 text-zinc-300 font-medium text-sm hover:bg-zinc-800 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                            {testing ? 'Testing…' : 'Test Connection'}
                        </button>
                        <button
                            type="submit"
                            disabled={saving || !form.email_address || !form.imap_host || !form.imap_username}
                            className="px-4 py-2 rounded-xl bg-zinc-50 text-zinc-950 font-bold text-sm hover:bg-zinc-200 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                            {saving ? 'Saving…' : 'Save Changes'}
                        </button>
                    </div>
                    <p className="text-xs text-zinc-600">
                        If you change the host, port, username, or password, the new combination is verified against the real mailbox before saving.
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
