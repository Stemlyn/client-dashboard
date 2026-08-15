"use client";

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Dialog } from '@/components/ui/dialog';
import { GSAPButton } from '@/components/ui/gsap-button';
import { authFetch } from '@/lib/api-client';
import { useToast } from '@/components/ui/toast';

interface RenameUserDialogProps {
    isOpen: boolean;
    onClose: () => void;
    userId: string | null;
    currentName: string | null;
    onSuccess: () => void;
}

export function RenameUserDialog({ isOpen, onClose, userId, currentName, onSuccess }: RenameUserDialogProps) {
    const [name, setName] = useState('');
    const [loading, setLoading] = useState(false);
    const { showToast } = useToast();

    useEffect(() => {
        if (isOpen) setName(currentName ?? '');
    }, [isOpen, currentName]);

    const save = async () => {
        if (!userId || !name.trim()) return;
        setLoading(true);
        try {
            const res = await authFetch(`/api/users/${userId}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ full_name: name.trim() }),
            });
            const data = await res.json();
            if (!res.ok) {
                showToast(data.error || 'Failed to rename.', 'error');
                return;
            }
            showToast('Name updated.', 'success');
            onSuccess();
            onClose();
        } catch {
            showToast('Network error.', 'error');
        } finally {
            setLoading(false);
        }
    };

    return (
        <Dialog isOpen={isOpen} onClose={onClose} title="Edit Name">
            <div className="p-6 space-y-6">
                <div className="flex flex-col gap-1.5">
                    <label className="text-xs text-zinc-500">Full Name</label>
                    <input
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        autoFocus
                        className="w-full bg-zinc-950/50 border border-zinc-800 rounded-lg px-3 py-2 text-sm text-zinc-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                    />
                </div>
                <div className="flex gap-3 justify-end">
                    <GSAPButton variant="secondary" onClick={onClose} disabled={loading} className="px-4 py-2 text-sm">
                        Cancel
                    </GSAPButton>
                    <GSAPButton variant="primary" onClick={save} disabled={loading || !name.trim()} className="px-6 py-2 text-sm">
                        {loading && <Loader2 size={16} className="animate-spin mr-2" />}
                        Save
                    </GSAPButton>
                </div>
            </div>
        </Dialog>
    );
}
