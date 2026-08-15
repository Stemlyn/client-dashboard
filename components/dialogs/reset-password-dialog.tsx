"use client";

import { useEffect, useState } from 'react';
import { KeyRound, Copy, Check, Loader2 } from 'lucide-react';
import { Dialog } from '@/components/ui/dialog';
import { GSAPButton } from '@/components/ui/gsap-button';
import { authFetch } from '@/lib/api-client';
import { useToast } from '@/components/ui/toast';

interface ResetPasswordDialogProps {
    isOpen: boolean;
    onClose: () => void;
    userId: string | null;
    userName: string | null;
}

/**
 * Admin resets any user's login password. Two stages in one dialog:
 * confirm the (destructive — it invalidates their current password)
 * action, then show the new plaintext password exactly once, since that's
 * the only moment it will ever exist outside a bcrypt hash.
 */
export function ResetPasswordDialog({ isOpen, onClose, userId, userName }: ResetPasswordDialogProps) {
    const [loading, setLoading] = useState(false);
    const [result, setResult] = useState<{ email: string; temporary_password: string } | null>(null);
    const [copied, setCopied] = useState(false);
    const { showToast } = useToast();

    useEffect(() => {
        if (isOpen) {
            setResult(null);
            setCopied(false);
        }
    }, [isOpen]);

    const confirmReset = async () => {
        if (!userId) return;
        setLoading(true);
        try {
            const res = await authFetch(`/api/users/${userId}/reset-password`, { method: 'POST' });
            const data = await res.json();
            if (!res.ok) {
                showToast(data.error || 'Failed to reset password.', 'error');
                return;
            }
            setResult(data.data);
        } catch {
            showToast('Network error.', 'error');
        } finally {
            setLoading(false);
        }
    };

    const copy = () => {
        if (!result) return;
        navigator.clipboard.writeText(result.temporary_password).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        });
    };

    return (
        <Dialog isOpen={isOpen} onClose={onClose} title="Reset Password">
            <div className="p-6 space-y-6">
                {!result ? (
                    <>
                        <div className="flex gap-4">
                            <div className="w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 text-amber-500 bg-amber-500/10">
                                <KeyRound size={24} />
                            </div>
                            <p className="text-sm text-zinc-400 leading-relaxed">
                                This immediately invalidates <span className="text-zinc-200 font-medium">{userName}</span>&apos;s current password
                                and generates a new one. They&apos;ll need the new password to log in — you&apos;ll need to relay it to them yourself.
                            </p>
                        </div>
                        <div className="flex gap-3 justify-end">
                            <GSAPButton variant="secondary" onClick={onClose} disabled={loading} className="px-4 py-2 text-sm">
                                Cancel
                            </GSAPButton>
                            <GSAPButton variant="danger" onClick={confirmReset} disabled={loading} className="px-6 py-2 text-sm">
                                {loading && <Loader2 size={16} className="animate-spin mr-2" />}
                                Reset Password
                            </GSAPButton>
                        </div>
                    </>
                ) : (
                    <>
                        <div className="flex flex-col gap-3">
                            <p className="text-sm text-zinc-400">
                                New password for <span className="text-zinc-200 font-medium">{result.email}</span> — shown once, not recoverable after you close this:
                            </p>
                            <div className="flex items-center justify-between gap-2 bg-zinc-950/50 border border-emerald-500/20 rounded-lg px-4 py-3">
                                <code className="text-sm text-emerald-400 font-mono">{result.temporary_password}</code>
                                <button
                                    onClick={copy}
                                    className="p-2 text-zinc-500 hover:text-zinc-200 hover:bg-zinc-800 rounded-lg transition-colors shrink-0"
                                >
                                    {copied ? <Check size={14} className="text-emerald-500" /> : <Copy size={14} />}
                                </button>
                            </div>
                        </div>
                        <div className="flex justify-end">
                            <GSAPButton variant="primary" onClick={onClose} className="px-6 py-2 text-sm">
                                Done
                            </GSAPButton>
                        </div>
                    </>
                )}
            </div>
        </Dialog>
    );
}
