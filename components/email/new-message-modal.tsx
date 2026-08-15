"use client";

import { useEffect, useRef } from 'react';
import { Dialog } from '@/components/ui/dialog';
import { EmailComposer } from '@/components/email/email-composer';

export function NewMessageModal({
    open,
    onClose,
    onCreated,
    onSent,
}: {
    open: boolean;
    onClose: () => void;
    onCreated: (workItemId: string) => void;
    onSent: () => void;
}) {
    // Dialog keeps its content mounted through its ~500ms close animation —
    // reopening before that finishes (a fast double-click, an accidental
    // close-then-reopen) would otherwise hand back the SAME EmailComposer
    // instance with whatever was typed still sitting in it. Bumping the key
    // on every fresh open forces a real remount, guaranteeing a blank
    // composer every time regardless of animation timing.
    const instanceKey = useRef(0);
    const wasOpen = useRef(open);
    if (open && !wasOpen.current) instanceKey.current += 1;
    wasOpen.current = open;

    return (
        <Dialog isOpen={open} onClose={onClose} title="New Message" className="max-w-2xl">
            <EmailComposer
                key={instanceKey.current}
                standalone
                onSent={onSent}
                onCreated={onCreated}
                onDraftHandled={onClose}
            />
        </Dialog>
    );
}
