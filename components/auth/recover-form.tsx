"use client";

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, CheckCircle2, KeyRound, Mail, ShieldCheck } from 'lucide-react';
import { OtpInput, type OtpInputHandle, type OtpStatus } from '@/components/ui/otp-input';

const RESEND_COOLDOWN_S = 60;

type Step = 'request' | 'verify' | 'reset';

export default function RecoverForm() {
    const [step, setStep] = useState<Step>('request');
    const [email, setEmail] = useState('');
    const [verifyInfo, setVerifyInfo] = useState('');
    const [resetToken, setResetToken] = useState<string | null>(null);
    const [otpStatus, setOtpStatus] = useState<OtpStatus>('idle');
    const [otpError, setOtpError] = useState('Incorrect code');
    const [newPassword, setNewPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [cooldown, setCooldown] = useState(0);
    const otpRef = useRef<OtpInputHandle>(null);
    const router = useRouter();

    useEffect(() => {
        if (cooldown <= 0) return;
        const t = setInterval(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
        return () => clearInterval(t);
    }, [cooldown]);

    const requestCode = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);
        setError(null);
        try {
            const res = await fetch('/api/auth/recover/request', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Something went wrong');
            if (!data.data.canProceed) {
                // No account, no recovery email on file, or the send itself
                // failed — say so plainly instead of pretending a code went
                // out, and stay on this screen so the user can fix the
                // email or try again.
                setError(data.data.message);
                return;
            }
            setVerifyInfo(data.data.message);
            setStep('verify');
            setCooldown(RESEND_COOLDOWN_S);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Something went wrong');
        } finally {
            setLoading(false);
        }
    };

    const resendCode = async () => {
        if (cooldown > 0) return;
        setError(null);
        try {
            const res = await fetch('/api/auth/recover/request', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email }),
            });
            const data = await res.json();
            if (data?.data?.message) setVerifyInfo(data.data.message);
            setCooldown(RESEND_COOLDOWN_S);
            otpRef.current?.clear();
            setOtpStatus('idle');
        } catch {
            // Network error — cooldown still resets so the button isn't stuck; the user can just try again.
        }
    };

    // Step 2: the code is checked on its own, before any password field is
    // shown — so a wrong code fails fast instead of only surfacing after
    // the user has also typed and confirmed a new password.
    const verifyCode = async (submittedCode: string) => {
        setLoading(true);
        try {
            const res = await fetch('/api/auth/recover/verify-code', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email, code: submittedCode }),
            });
            const data = await res.json();
            if (!res.ok) {
                setOtpStatus('error');
                setOtpError(data.error || 'Incorrect code');
                return;
            }
            setOtpStatus('success');
            setResetToken(data.data.reset_token);
            setTimeout(() => setStep('reset'), 500);
        } catch {
            setOtpStatus('error');
            setOtpError('Network error — try again');
        } finally {
            setLoading(false);
        }
    };

    // Step 3: only reachable with a verified reset token — the original
    // code is never sent again here.
    const resetPassword = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!resetToken) return;
        if (newPassword !== confirmPassword) {
            setError('Passwords do not match');
            return;
        }
        if (newPassword.length < 8) {
            setError('Password must be at least 8 characters');
            return;
        }
        setLoading(true);
        setError(null);
        try {
            const res = await fetch('/api/auth/recover/confirm', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email, reset_token: resetToken, new_password: newPassword }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Reset failed');
            router.push('/login');
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Reset failed');
        } finally {
            setLoading(false);
        }
    };

    const startOver = () => {
        setStep('request');
        setResetToken(null);
        setError(null);
        setOtpStatus('idle');
    };

    return (
        <div className="w-full max-w-md p-8 space-y-8 bg-zinc-900/50 backdrop-blur-xl rounded-2xl border border-zinc-800/50 shadow-2xl">
            <div className="text-center space-y-3">
                <div className="mx-auto w-11 h-11 rounded-full bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center">
                    {step === 'request' && <Mail size={18} className="text-emerald-400" />}
                    {step === 'verify' && <ShieldCheck size={18} className="text-emerald-400" />}
                    {step === 'reset' && <CheckCircle2 size={18} className="text-emerald-400" />}
                </div>
                <h1 className="text-2xl font-bold tracking-tight text-zinc-50">
                    {step === 'request' && 'Recover your account'}
                    {step === 'verify' && 'Enter verification code'}
                    {step === 'reset' && 'Choose a new password'}
                </h1>
                <p className="text-sm text-zinc-500 leading-relaxed">
                    {step === 'request' && 'Enter your login email and we\'ll check it against your organization.'}
                    {step === 'verify' && verifyInfo}
                    {step === 'reset' && 'Code verified. Set a new password to finish recovering your account.'}
                </p>
            </div>

            {step === 'request' && (
                <form onSubmit={requestCode} className="space-y-6">
                    <div className="space-y-2">
                        <label className="text-sm font-medium text-zinc-400 ml-1" htmlFor="email">
                            Login Email
                        </label>
                        <input
                            id="email"
                            type="email"
                            placeholder="name@company.com"
                            required
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                            className="w-full px-4 py-3 bg-zinc-950/50 border border-zinc-800 rounded-xl text-zinc-50 placeholder:text-zinc-600 focus:outline-none focus:ring-2 focus:ring-zinc-700 transition-all duration-200"
                        />
                    </div>

                    {error && (
                        <div className="p-3 text-sm bg-rose-500/10 border border-rose-500/20 text-rose-400 rounded-lg">{error}</div>
                    )}

                    <button
                        type="submit"
                        disabled={loading}
                        className="w-full py-3 px-4 bg-zinc-50 hover:bg-zinc-200 text-zinc-950 font-semibold rounded-xl shadow-lg transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                        {loading ? 'Checking…' : 'Send Recovery Code'}
                    </button>
                </form>
            )}

            {step === 'verify' && (
                <div className="space-y-6">
                    <div className="flex flex-col items-center gap-3">
                        <OtpInput
                            ref={otpRef}
                            length={6}
                            mode="numeric"
                            autoFocus
                            disabled={loading || otpStatus === 'success'}
                            status={otpStatus}
                            onChange={() => { if (otpStatus !== 'idle') setOtpStatus('idle'); }}
                            onComplete={(v) => verifyCode(v)}
                            label="Verification code"
                            errorMessage={otpError}
                            successMessage="Verified"
                        />
                        <button
                            type="button"
                            onClick={resendCode}
                            disabled={cooldown > 0}
                            className="text-xs text-zinc-500 hover:text-zinc-300 disabled:text-zinc-700 disabled:cursor-not-allowed transition-colors"
                        >
                            {cooldown > 0 ? `Resend code in ${cooldown}s` : 'Resend code'}
                        </button>
                    </div>

                    <button
                        type="button"
                        onClick={startOver}
                        className="w-full flex items-center justify-center gap-1.5 text-xs text-zinc-500 hover:text-zinc-300 transition-colors"
                    >
                        <ArrowLeft size={12} /> Use a different email
                    </button>
                </div>
            )}

            {step === 'reset' && (
                <form onSubmit={resetPassword} className="space-y-6">
                    <div className="flex items-center gap-2 p-3 text-sm bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 rounded-lg">
                        <CheckCircle2 size={15} className="shrink-0" /> Code verified — you can now set a new password.
                    </div>

                    <div className="space-y-2">
                        <label className="text-sm font-medium text-zinc-400 ml-1" htmlFor="new_password">
                            New Password
                        </label>
                        <input
                            id="new_password"
                            type="password"
                            placeholder="••••••••"
                            required
                            autoFocus
                            value={newPassword}
                            onChange={(e) => setNewPassword(e.target.value)}
                            className="w-full px-4 py-3 bg-zinc-950/50 border border-zinc-800 rounded-xl text-zinc-50 placeholder:text-zinc-600 focus:outline-none focus:ring-2 focus:ring-zinc-700 transition-all duration-200"
                        />
                    </div>

                    <div className="space-y-2">
                        <label className="text-sm font-medium text-zinc-400 ml-1" htmlFor="confirm_password">
                            Confirm Password
                        </label>
                        <input
                            id="confirm_password"
                            type="password"
                            placeholder="••••••••"
                            required
                            value={confirmPassword}
                            onChange={(e) => setConfirmPassword(e.target.value)}
                            className="w-full px-4 py-3 bg-zinc-950/50 border border-zinc-800 rounded-xl text-zinc-50 placeholder:text-zinc-600 focus:outline-none focus:ring-2 focus:ring-zinc-700 transition-all duration-200"
                        />
                    </div>

                    {error && (
                        <div className="p-3 text-sm bg-rose-500/10 border border-rose-500/20 text-rose-400 rounded-lg">{error}</div>
                    )}

                    <button
                        type="submit"
                        disabled={loading}
                        className="w-full flex items-center justify-center gap-2 py-3 px-4 bg-zinc-50 hover:bg-zinc-200 text-zinc-950 font-semibold rounded-xl shadow-lg transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                        <KeyRound size={16} />
                        {loading ? 'Resetting…' : 'Reset Password'}
                    </button>

                    <button
                        type="button"
                        onClick={startOver}
                        className="w-full flex items-center justify-center gap-1.5 text-xs text-zinc-500 hover:text-zinc-300 transition-colors"
                    >
                        <ArrowLeft size={12} /> Use a different email
                    </button>
                </form>
            )}

            <div className="text-center">
                <Link href="/login" className="text-sm text-zinc-500 hover:text-zinc-300 transition-colors">
                    ← Back to login
                </Link>
            </div>
        </div>
    );
}
