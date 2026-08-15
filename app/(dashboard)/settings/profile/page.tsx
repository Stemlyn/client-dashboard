"use client";

import { useEffect, useState } from 'react';
import { Eye, EyeOff, User as UserIcon, KeyRound, Mail, ShieldCheck, LifeBuoy, X } from 'lucide-react';
import { useToast } from '@/components/ui/toast';

interface Profile {
    email: string;
    full_name: string;
    role: string;
    tenant_name: string;
    department_name: string | null;
    recovery_email: string | null;
    recovery_email_verified: boolean;
}

function PasswordField({
    label,
    value,
    onChange,
    autoComplete,
}: {
    label: string;
    value: string;
    onChange: (v: string) => void;
    autoComplete: string;
}) {
    const [visible, setVisible] = useState(false);
    return (
        <div className="flex flex-col gap-1.5">
            <label className="text-xs text-zinc-500">{label}</label>
            <div className="relative">
                <input
                    type={visible ? 'text' : 'password'}
                    value={value}
                    onChange={(e) => onChange(e.target.value)}
                    autoComplete={autoComplete}
                    className="w-full bg-zinc-950/50 border border-zinc-800 rounded-lg pl-3 pr-10 py-2 text-sm text-zinc-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                />
                <button
                    type="button"
                    onClick={() => setVisible((v) => !v)}
                    className="absolute right-0 top-0 h-full px-3 text-zinc-500 hover:text-zinc-300"
                    tabIndex={-1}
                >
                    {visible ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
            </div>
        </div>
    );
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function ProfilePage() {
    const [profile, setProfile] = useState<Profile | null>(null);

    const [fullName, setFullName] = useState('');
    const [savingName, setSavingName] = useState(false);

    const [email, setEmail] = useState('');
    const [pendingEmail, setPendingEmail] = useState<string | null>(null);
    const [otpCode, setOtpCode] = useState('');
    const [sendingCode, setSendingCode] = useState(false);
    const [confirmingCode, setConfirmingCode] = useState(false);

    const [recoveryEmail, setRecoveryEmail] = useState('');
    const [pendingRecoveryEmail, setPendingRecoveryEmail] = useState<string | null>(null);
    const [recoveryOtpCode, setRecoveryOtpCode] = useState('');
    const [sendingRecoveryCode, setSendingRecoveryCode] = useState(false);
    const [confirmingRecoveryCode, setConfirmingRecoveryCode] = useState(false);
    const [removingRecoveryEmail, setRemovingRecoveryEmail] = useState(false);

    const [currentPassword, setCurrentPassword] = useState('');
    const [newPassword, setNewPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [savingPassword, setSavingPassword] = useState(false);

    const { showToast } = useToast();

    const load = () => {
        fetch('/api/me')
            .then((r) => r.json())
            .then((d) => {
                setProfile(d.data);
                setFullName(d.data?.full_name ?? '');
                setEmail(d.data?.email ?? '');
                setRecoveryEmail(d.data?.recovery_email ?? '');
            });
    };

    useEffect(load, []);

    const nameDirty = profile !== null && fullName.trim() !== profile.full_name && fullName.trim().length > 0;

    const saveName = async () => {
        if (!nameDirty) return;
        setSavingName(true);
        try {
            const res = await fetch('/api/me', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ full_name: fullName.trim() }),
            });
            const data = await res.json();
            if (!res.ok) {
                showToast(data.error || 'Failed to save.', 'error');
                return;
            }
            showToast('Name updated.', 'success');
            load();
        } catch {
            showToast('Network error.', 'error');
        } finally {
            setSavingName(false);
        }
    };

    const trimmedEmail = email.trim().toLowerCase();
    const emailValid = EMAIL_PATTERN.test(trimmedEmail);
    const emailDirty = profile !== null && trimmedEmail !== profile.email;

    const sendCode = async () => {
        if (!emailDirty || !emailValid) return;
        setSendingCode(true);
        try {
            const res = await fetch('/api/me/email/request-change', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ new_email: trimmedEmail }),
            });
            const data = await res.json();
            if (!res.ok) {
                showToast(data.error || 'Failed to send verification code.', 'error');
                return;
            }
            setPendingEmail(trimmedEmail);
            setOtpCode('');
            showToast(`Verification code sent to ${trimmedEmail}.`, 'success');
        } catch {
            showToast('Network error.', 'error');
        } finally {
            setSendingCode(false);
        }
    };

    const cancelEmailChange = () => {
        setPendingEmail(null);
        setOtpCode('');
        setEmail(profile?.email ?? '');
    };

    const confirmCode = async () => {
        if (otpCode.trim().length !== 6) return;
        setConfirmingCode(true);
        try {
            const res = await fetch('/api/me/email/confirm-change', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ code: otpCode.trim() }),
            });
            const data = await res.json();
            if (!res.ok) {
                showToast(data.error || 'Verification failed.', 'error');
                return;
            }
            showToast('Email updated — log in with your new email next time.', 'success');
            setPendingEmail(null);
            setOtpCode('');
            load();
        } catch {
            showToast('Network error.', 'error');
        } finally {
            setConfirmingCode(false);
        }
    };

    const trimmedRecoveryEmail = recoveryEmail.trim().toLowerCase();
    const recoveryEmailValid = EMAIL_PATTERN.test(trimmedRecoveryEmail);
    const recoveryEmailDirty = profile !== null && trimmedRecoveryEmail !== (profile.recovery_email ?? '');

    const sendRecoveryCode = async () => {
        if (!recoveryEmailDirty || !recoveryEmailValid) return;
        setSendingRecoveryCode(true);
        try {
            const res = await fetch('/api/me/recovery-email/request', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ recovery_email: trimmedRecoveryEmail }),
            });
            const data = await res.json();
            if (!res.ok) {
                showToast(data.error || 'Failed to send verification code.', 'error');
                return;
            }
            setPendingRecoveryEmail(trimmedRecoveryEmail);
            setRecoveryOtpCode('');
            showToast(`Verification code sent to ${trimmedRecoveryEmail}.`, 'success');
        } catch {
            showToast('Network error.', 'error');
        } finally {
            setSendingRecoveryCode(false);
        }
    };

    const cancelRecoveryEmailChange = () => {
        setPendingRecoveryEmail(null);
        setRecoveryOtpCode('');
        setRecoveryEmail(profile?.recovery_email ?? '');
    };

    const confirmRecoveryCode = async () => {
        if (recoveryOtpCode.trim().length !== 6) return;
        setConfirmingRecoveryCode(true);
        try {
            const res = await fetch('/api/me/recovery-email/confirm', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ code: recoveryOtpCode.trim() }),
            });
            const data = await res.json();
            if (!res.ok) {
                showToast(data.error || 'Verification failed.', 'error');
                return;
            }
            showToast('Recovery email verified.', 'success');
            setPendingRecoveryEmail(null);
            setRecoveryOtpCode('');
            load();
        } catch {
            showToast('Network error.', 'error');
        } finally {
            setConfirmingRecoveryCode(false);
        }
    };

    const removeRecoveryEmail = async () => {
        setRemovingRecoveryEmail(true);
        try {
            const res = await fetch('/api/me/recovery-email', { method: 'DELETE' });
            if (!res.ok) {
                showToast('Failed to remove recovery email.', 'error');
                return;
            }
            showToast('Recovery email removed.', 'success');
            setRecoveryEmail('');
            load();
        } catch {
            showToast('Network error.', 'error');
        } finally {
            setRemovingRecoveryEmail(false);
        }
    };

    const passwordsMatch = newPassword.length > 0 && newPassword === confirmPassword;
    const passwordLongEnough = newPassword.length >= 8;
    const canSubmitPassword = currentPassword.length > 0 && passwordLongEnough && passwordsMatch;

    const savePassword = async () => {
        if (!canSubmitPassword) return;
        setSavingPassword(true);
        try {
            const res = await fetch('/api/me/password', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
            });
            const data = await res.json();
            if (!res.ok) {
                showToast(data.error || 'Failed to change password.', 'error');
                return;
            }
            showToast('Password changed.', 'success');
            setCurrentPassword('');
            setNewPassword('');
            setConfirmPassword('');
        } catch {
            showToast('Network error.', 'error');
        } finally {
            setSavingPassword(false);
        }
    };

    if (!profile) {
        return <div className="text-sm text-zinc-500 py-8 text-center">Loading…</div>;
    }

    return (
        <div className="flex flex-col gap-6 max-w-xl">
            <div>
                <h2 className="text-xl font-bold tracking-tight">Profile</h2>
                <p className="text-zinc-500 text-sm">Your personal account details and login.</p>
            </div>

            {/* Personal Details */}
            <div className="flex flex-col gap-5 p-5 rounded-xl border border-zinc-800/50 bg-zinc-900/30">
                <div className="flex items-center gap-2">
                    <UserIcon size={16} className="text-zinc-500" />
                    <span className="text-sm font-bold text-zinc-200">Personal Details</span>
                </div>

                <div className="flex flex-col gap-1.5">
                    <label className="text-xs text-zinc-500">Full Name</label>
                    <div className="flex items-center gap-2">
                        <input
                            value={fullName}
                            onChange={(e) => setFullName(e.target.value)}
                            className="flex-1 bg-zinc-950/50 border border-zinc-800 rounded-lg px-3 py-2 text-sm text-zinc-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                        />
                        <button
                            onClick={saveName}
                            disabled={!nameDirty || savingName}
                            className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-black font-bold text-sm transition-colors disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
                        >
                            {savingName ? 'Saving…' : 'Save'}
                        </button>
                    </div>
                </div>

                <div className="grid grid-cols-2 gap-4">
                    <div className="flex flex-col gap-1.5">
                        <span className="text-xs text-zinc-500">Role</span>
                        <span className="text-sm text-zinc-300 capitalize">{profile.role}</span>
                    </div>
                    <div className="flex flex-col gap-1.5">
                        <span className="text-xs text-zinc-500">Department</span>
                        <span className="text-sm text-zinc-300">{profile.department_name ?? 'Unassigned'}</span>
                    </div>
                </div>
            </div>

            {/* Email — verified change */}
            <div className="flex flex-col gap-5 p-5 rounded-xl border border-zinc-800/50 bg-zinc-900/30">
                <div className="flex items-center gap-2">
                    <Mail size={16} className="text-zinc-500" />
                    <span className="text-sm font-bold text-zinc-200">Email</span>
                </div>

                <div className="flex flex-col gap-1.5">
                    <label className="text-xs text-zinc-500">This is also your login</label>
                    <input
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        type="email"
                        disabled={pendingEmail !== null}
                        className="w-full bg-zinc-950/50 border border-zinc-800 rounded-lg px-3 py-2 text-sm text-zinc-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 disabled:opacity-60"
                    />
                    {emailDirty && !emailValid && (
                        <span className="text-xs text-rose-400">Enter a valid email address.</span>
                    )}
                </div>

                {pendingEmail === null ? (
                    <button
                        onClick={sendCode}
                        disabled={!emailDirty || !emailValid || sendingCode}
                        className="self-start px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-black font-bold text-sm transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                        {sendingCode ? 'Sending…' : 'Send Verification Code'}
                    </button>
                ) : (
                    <div className="flex flex-col gap-3 p-4 rounded-xl border border-emerald-500/20 bg-emerald-500/5">
                        <div className="flex items-center gap-2 text-sm text-emerald-400">
                            <ShieldCheck size={15} />
                            Code sent to {pendingEmail} — check your inbox.
                        </div>
                        <div className="flex items-center gap-2">
                            <input
                                value={otpCode}
                                onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                                placeholder="123456"
                                inputMode="numeric"
                                className="w-32 bg-zinc-950/50 border border-zinc-800 rounded-lg px-3 py-2 text-sm text-zinc-200 tracking-widest text-center focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                            />
                            <button
                                onClick={confirmCode}
                                disabled={otpCode.trim().length !== 6 || confirmingCode}
                                className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-black font-bold text-sm transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                                {confirmingCode ? 'Verifying…' : 'Confirm'}
                            </button>
                            <button
                                onClick={cancelEmailChange}
                                disabled={confirmingCode}
                                className="px-4 py-2 rounded-xl text-zinc-500 hover:text-rose-400 font-medium text-sm transition-colors"
                            >
                                Cancel
                            </button>
                        </div>
                        <button
                            onClick={sendCode}
                            disabled={sendingCode}
                            className="self-start text-xs text-zinc-500 hover:text-zinc-300 transition-colors"
                        >
                            {sendingCode ? 'Resending…' : 'Resend code'}
                        </button>
                    </div>
                )}
            </div>

            {/* Recovery Email */}
            <div className="flex flex-col gap-5 p-5 rounded-xl border border-zinc-800/50 bg-zinc-900/30">
                <div className="flex items-center gap-2">
                    <LifeBuoy size={16} className="text-zinc-500" />
                    <span className="text-sm font-bold text-zinc-200">Recovery Email</span>
                </div>
                <p className="text-xs text-zinc-500 -mt-3">
                    Used only if you&apos;re locked out and can&apos;t sign in — a password reset code goes here, not to your login email.
                </p>

                {profile.recovery_email_verified && !recoveryEmailDirty && (
                    <div className="flex items-center justify-between gap-2 bg-emerald-500/5 border border-emerald-500/20 rounded-lg px-3 py-2">
                        <div className="flex items-center gap-2 text-sm text-emerald-400">
                            <ShieldCheck size={14} />
                            {profile.recovery_email} is verified
                        </div>
                        <button
                            onClick={removeRecoveryEmail}
                            disabled={removingRecoveryEmail}
                            className="p-1.5 text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 rounded-lg transition-colors"
                            title="Remove recovery email"
                        >
                            <X size={14} />
                        </button>
                    </div>
                )}

                <div className="flex flex-col gap-1.5">
                    <label className="text-xs text-zinc-500">{profile.recovery_email_verified ? 'Replace with' : 'Add a recovery email'}</label>
                    <input
                        value={recoveryEmail}
                        onChange={(e) => setRecoveryEmail(e.target.value)}
                        type="email"
                        placeholder="you@personal-email.com"
                        disabled={pendingRecoveryEmail !== null}
                        className="w-full bg-zinc-950/50 border border-zinc-800 rounded-lg px-3 py-2 text-sm text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 disabled:opacity-60"
                    />
                    {recoveryEmailDirty && !recoveryEmailValid && (
                        <span className="text-xs text-rose-400">Enter a valid email address.</span>
                    )}
                </div>

                {pendingRecoveryEmail === null ? (
                    <button
                        onClick={sendRecoveryCode}
                        disabled={!recoveryEmailDirty || !recoveryEmailValid || sendingRecoveryCode}
                        className="self-start px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-black font-bold text-sm transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                        {sendingRecoveryCode ? 'Sending…' : 'Send Verification Code'}
                    </button>
                ) : (
                    <div className="flex flex-col gap-3 p-4 rounded-xl border border-emerald-500/20 bg-emerald-500/5">
                        <div className="flex items-center gap-2 text-sm text-emerald-400">
                            <ShieldCheck size={15} />
                            Code sent to {pendingRecoveryEmail} — check your inbox.
                        </div>
                        <div className="flex items-center gap-2">
                            <input
                                value={recoveryOtpCode}
                                onChange={(e) => setRecoveryOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                                placeholder="123456"
                                inputMode="numeric"
                                className="w-32 bg-zinc-950/50 border border-zinc-800 rounded-lg px-3 py-2 text-sm text-zinc-200 tracking-widest text-center focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                            />
                            <button
                                onClick={confirmRecoveryCode}
                                disabled={recoveryOtpCode.trim().length !== 6 || confirmingRecoveryCode}
                                className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-black font-bold text-sm transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                                {confirmingRecoveryCode ? 'Verifying…' : 'Confirm'}
                            </button>
                            <button
                                onClick={cancelRecoveryEmailChange}
                                disabled={confirmingRecoveryCode}
                                className="px-4 py-2 rounded-xl text-zinc-500 hover:text-rose-400 font-medium text-sm transition-colors"
                            >
                                Cancel
                            </button>
                        </div>
                        <button
                            onClick={sendRecoveryCode}
                            disabled={sendingRecoveryCode}
                            className="self-start text-xs text-zinc-500 hover:text-zinc-300 transition-colors"
                        >
                            {sendingRecoveryCode ? 'Resending…' : 'Resend code'}
                        </button>
                    </div>
                )}
            </div>

            {/* Change Password */}
            <div className="flex flex-col gap-5 p-5 rounded-xl border border-zinc-800/50 bg-zinc-900/30">
                <div className="flex items-center gap-2">
                    <KeyRound size={16} className="text-zinc-500" />
                    <span className="text-sm font-bold text-zinc-200">Change Password</span>
                </div>

                <PasswordField label="Current Password" value={currentPassword} onChange={setCurrentPassword} autoComplete="current-password" />
                <PasswordField label="New Password" value={newPassword} onChange={setNewPassword} autoComplete="new-password" />
                <PasswordField label="Confirm New Password" value={confirmPassword} onChange={setConfirmPassword} autoComplete="new-password" />

                <div className="flex flex-col gap-1 text-xs">
                    <span className={newPassword.length === 0 ? 'text-zinc-600' : passwordLongEnough ? 'text-emerald-500' : 'text-rose-400'}>
                        · At least 8 characters
                    </span>
                    <span className={confirmPassword.length === 0 ? 'text-zinc-600' : passwordsMatch ? 'text-emerald-500' : 'text-rose-400'}>
                        · Passwords match
                    </span>
                </div>

                <button
                    onClick={savePassword}
                    disabled={!canSubmitPassword || savingPassword}
                    className="self-start px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-black font-bold text-sm transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                >
                    {savingPassword ? 'Saving…' : 'Change Password'}
                </button>
            </div>
        </div>
    );
}
