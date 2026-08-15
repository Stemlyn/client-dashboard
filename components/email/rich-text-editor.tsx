"use client";

import { useEffect, useRef } from 'react';
import { Bold, Italic, Underline, List, ListOrdered, Link as LinkIcon, Quote, Undo2, Redo2 } from 'lucide-react';
import { cn } from '@/components/ui/dashboard-components';
import { sanitizeRichHtml } from '@/lib/sanitize-html';
import { adaptEmailHtmlForDarkBackground } from '@/lib/adapt-email-html';

// Layout-only rules (list markers, blockquote shape) — color is deliberately
// separate (see RichTextView below) since the editor and the two display
// modes each need different link/quote colors.
const STRUCTURE_CLASS =
    '[&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_a]:underline ' +
    '[&_blockquote]:border-l-2 [&_blockquote]:pl-3 [&_blockquote]:my-1';

function ToolbarButton({
    onClick,
    icon: Icon,
    label,
}: {
    onClick: () => void;
    icon: React.ElementType;
    label: string;
}) {
    return (
        <button
            type="button"
            title={label}
            onMouseDown={(e) => e.preventDefault()}
            onClick={onClick}
            className="p-1.5 rounded-md text-zinc-500 hover:text-zinc-200 hover:bg-zinc-800 transition-colors"
        >
            <Icon size={14} />
        </button>
    );
}

/**
 * A minimal contentEditable-based rich text editor — no external editor
 * dependency. Uncontrolled by design: `defaultValue` seeds the DOM once
 * (sanitized) via an imperative mount-only effect, then the browser owns
 * editing state. The initial HTML is deliberately NOT passed through
 * `dangerouslySetInnerHTML` in JSX — React re-diffs that prop against the
 * live-changing `defaultValue` on every parent re-render (it changes on
 * every keystroke, since the caller's state updates via `onChange`), and
 * replacing `innerHTML` resets the caret to position 0. With a fast typist
 * that turns every keystroke into an insert-at-start, silently reversing
 * whatever they type. Callers that need to reset content (switching
 * drafts, discarding) should remount via a `key` prop rather than pushing
 * a new `defaultValue`.
 */
export function RichTextEditor({
    defaultValue,
    onChange,
    placeholder,
    minHeightClass = 'min-h-[160px]',
}: {
    defaultValue: string;
    onChange: (html: string) => void;
    placeholder?: string;
    minHeightClass?: string;
}) {
    const ref = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (ref.current) {
            ref.current.innerHTML = sanitizeRichHtml(defaultValue);
        }
        // Mount-only, intentionally — see component doc above.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const applyCommand = (command: string, value?: string) => {
        ref.current?.focus();
        document.execCommand(command, false, value);
        onChange(ref.current?.innerHTML ?? '');
    };

    const insertLink = () => {
        const url = window.prompt('Link URL');
        if (url) applyCommand('createLink', url);
    };

    // Pasting normally carries the source's inline styles (fonts, colors,
    // sizes copied from Word, a webpage, another email) straight into the
    // message. Force plain text instead, so every paste picks up this
    // editor's own styling — `insertText` (not a manual DOM splice) so it
    // still respects the current selection/cursor position and fires the
    // same native input event `onInput` already listens for.
    const handlePaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
        e.preventDefault();
        const text = e.clipboardData.getData('text/plain');
        document.execCommand('insertText', false, text);
    };

    return (
        <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-0.5 flex-wrap border border-zinc-800 rounded-lg px-1 py-1 bg-zinc-950/30">
                <ToolbarButton onClick={() => applyCommand('bold')} icon={Bold} label="Bold" />
                <ToolbarButton onClick={() => applyCommand('italic')} icon={Italic} label="Italic" />
                <ToolbarButton onClick={() => applyCommand('underline')} icon={Underline} label="Underline" />
                <span className="w-px h-4 bg-zinc-800 mx-1" />
                <ToolbarButton onClick={() => applyCommand('insertUnorderedList')} icon={List} label="Bullet list" />
                <ToolbarButton onClick={() => applyCommand('insertOrderedList')} icon={ListOrdered} label="Numbered list" />
                <span className="w-px h-4 bg-zinc-800 mx-1" />
                <ToolbarButton onClick={insertLink} icon={LinkIcon} label="Link" />
                <ToolbarButton onClick={() => applyCommand('formatBlock', 'blockquote')} icon={Quote} label="Quote" />
                <span className="w-px h-4 bg-zinc-800 mx-1" />
                <ToolbarButton onClick={() => applyCommand('undo')} icon={Undo2} label="Undo" />
                <ToolbarButton onClick={() => applyCommand('redo')} icon={Redo2} label="Redo" />
            </div>
            <div
                ref={ref}
                contentEditable
                suppressContentEditableWarning
                onInput={() => onChange(ref.current?.innerHTML ?? '')}
                onPaste={handlePaste}
                data-placeholder={placeholder}
                className={cn(
                    'bg-zinc-950/50 border border-zinc-800 rounded-lg px-3 py-2 text-sm text-zinc-200',
                    'focus:outline-none focus:ring-2 focus:ring-emerald-500/20 overflow-y-auto',
                    'empty:before:content-[attr(data-placeholder)] empty:before:text-zinc-600',
                    '[&_a]:text-emerald-400 [&_blockquote]:border-zinc-700 [&_blockquote]:text-zinc-500',
                    STRUCTURE_CLASS,
                    minHeightClass
                )}
            />
        </div>
    );
}

/**
 * Read-only rendering of stored rich content — same layout rules as the
 * editor. `surface="mail"` is for real email HTML, inbound OR outbound:
 * every real-world signature (including a user's own, configured once in
 * Settings and auto-inserted into everything sent) sets explicit colors —
 * `color: black`, a `bgcolor="#ffffff"` table, navy brand blues — authored
 * on the assumption of a white page. There's no "this message definitely
 * has no foreign colors" case to skip, since even outbound mail carries
 * the user's own white-page-authored signature.
 *
 * Two things were tried and rejected before this: a plain white card
 * (faithful to the original colors, but every message becomes a visible
 * box in an otherwise all-dark UI) and a blanket CSS `invert()` filter (no
 * box, but it recolors everything uniformly, including colors that were
 * already fine, drifting a clean brand blue to a worse hue for no reason).
 * `adaptEmailHtmlForDarkBackground` is the actual technique Outlook/Gmail
 * dark mode uses: touch only the colors that need it — lighten what's too
 * dark to read, clear what's too light and would show as a white patch,
 * leave everything else (and every image) exactly as authored.
 */
export function RichTextView({ html, surface = 'chat' }: { html: string; surface?: 'chat' | 'mail' }) {
    if (surface === 'mail') {
        return (
            <div
                className={cn('text-sm leading-relaxed text-zinc-100 [&_a]:text-sky-400', STRUCTURE_CLASS)}
                dangerouslySetInnerHTML={{ __html: adaptEmailHtmlForDarkBackground(html) }}
            />
        );
    }
    return (
        <div
            className={cn(
                'text-sm leading-relaxed text-zinc-300 [&_a]:text-emerald-400 [&_blockquote]:border-zinc-700 [&_blockquote]:text-zinc-500',
                STRUCTURE_CLASS
            )}
            dangerouslySetInnerHTML={{ __html: sanitizeRichHtml(html) }}
        />
    );
}
