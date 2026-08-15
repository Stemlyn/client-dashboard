"use client";

import { useState } from 'react';
import { PenLine } from 'lucide-react';
import { cn } from '@/components/ui/dashboard-components';

export interface ComposerSignature {
    id: string;
    name: string;
    is_default: boolean;
}

/**
 * Per-message signature toggle + picker — click to include/exclude the
 * currently selected signature, use the dropdown to change which one (or
 * pick "None"). Lives beside the other compose-configuration controls
 * (attach, expand fields), not beside Send, since it configures the
 * message rather than committing it.
 */
export function SignatureControl({
    signatures,
    selectedId,
    onSelect,
}: {
    signatures: ComposerSignature[];
    selectedId: string | null;
    onSelect: (id: string | null) => void;
}) {
    const [open, setOpen] = useState(false);

    if (signatures.length === 0) return null;

    const selected = signatures.find((s) => s.id === selectedId) ?? null;

    return (
        <div className="relative shrink-0">
            <button
                onClick={() => setOpen((o) => !o)}
                className={cn(
                    'p-2 rounded-full transition-colors',
                    selected ? 'text-emerald-400 bg-emerald-500/10' : 'text-zinc-500 hover:text-zinc-300 hover:bg-zinc-800/60'
                )}
                title={selected ? `Signature: ${selected.name}` : 'No signature'}
            >
                <PenLine size={17} />
            </button>
            {open && (
                <>
                    <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
                    <div className="absolute z-50 bottom-full left-0 mb-1.5 w-48 rounded-lg border border-zinc-800 bg-zinc-900 shadow-xl p-1 flex flex-col gap-0.5">
                        <span className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-widest text-zinc-600">
                            Signature
                        </span>
                        <button
                            onClick={() => { onSelect(null); setOpen(false); }}
                            className={cn(
                                'text-left px-2.5 py-1.5 rounded-md text-xs transition-colors',
                                selectedId === null ? 'text-zinc-100 bg-zinc-800' : 'text-zinc-400 hover:bg-zinc-800'
                            )}
                        >
                            None
                        </button>
                        {signatures.map((s) => (
                            <button
                                key={s.id}
                                onClick={() => { onSelect(s.id); setOpen(false); }}
                                className={cn(
                                    'text-left px-2.5 py-1.5 rounded-md text-xs transition-colors flex items-center justify-between gap-2',
                                    selectedId === s.id ? 'text-zinc-100 bg-zinc-800' : 'text-zinc-300 hover:bg-zinc-800'
                                )}
                            >
                                {s.name}
                                {s.is_default && <span className="text-[9px] text-amber-500 shrink-0">default</span>}
                            </button>
                        ))}
                    </div>
                </>
            )}
        </div>
    );
}
