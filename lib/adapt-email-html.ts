"use client";

import { sanitizeRichHtml } from '@/lib/sanitize-html';

// Real email HTML sets colors assuming it will sit on a white page —
// `color: black`, a `bgcolor="#ffffff"` table, navy brand blues. Two ways
// to make that legible on our dark chat background:
//
//  1. Wrap it in its own white card. Faithful, but every message becomes a
//     visible box floating in an otherwise all-dark UI.
//  2. Blanket-invert the colors (CSS `filter: invert() hue-rotate(180deg)`).
//     No box, but it recolors EVERYTHING uniformly, including colors that
//     were already perfectly readable — a clean mid-tone brand blue drifts
//     to a different, often worse hue for no reason.
//
// Real mail clients (Outlook, Gmail) do neither: they adjust only the
// colors that actually need it. A near-black color gets lightened just
// enough to read; a color that's already mid-tone or light is left alone.
// That's what this does — walk the DOM, and for every inline
// `color`/`background-color`, nudge only what's actually too dark (text)
// or too light (backgrounds, which would otherwise show as a white patch
// against our dark chrome). Images are never touched by any of this — it
// only rewrites style/attribute strings, nothing about how <img> renders.
const TEXT_LIGHTEN_BELOW = 45; // lightness % — darker than this reads as invisible-ish on our bg
const BG_CLEAR_ABOVE = 70; // lightness % — lighter than this reads as a visible white patch

function resolveToRgba(colorValue: string): { r: number; g: number; b: number; a: number } | null {
    const probe = document.createElement('span');
    probe.style.color = colorValue;
    probe.style.position = 'absolute';
    probe.style.visibility = 'hidden';
    document.body.appendChild(probe);
    const resolved = getComputedStyle(probe).color;
    document.body.removeChild(probe);
    const match = resolved.match(/rgba?\(([^)]+)\)/);
    if (!match) return null;
    const parts = match[1].split(',').map((p) => parseFloat(p));
    if (parts.length < 3 || parts.some(Number.isNaN)) return null;
    return { r: parts[0], g: parts[1], b: parts[2], a: parts[3] ?? 1 };
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
    r /= 255;
    g /= 255;
    b /= 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    const d = max - min;
    if (d === 0) return [0, 0, l * 100];

    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h: number;
    switch (max) {
        case r:
            h = (g - b) / d + (g < b ? 6 : 0);
            break;
        case g:
            h = (b - r) / d + 2;
            break;
        default:
            h = (r - g) / d + 4;
    }
    return [h * 60, s * 100, l * 100];
}

/**
 * Adapts real email HTML for display on our dark chat background —
 * lightens only colors dark enough to be unreadable, clears only
 * backgrounds light enough to show as a stray white patch, and leaves
 * every other color (and every image) exactly as authored. Sanitizes
 * internally via the same DOMPurify pass every rendered message body goes
 * through, so this is safe to call with a raw stored body_html directly,
 * not just already-sanitized output.
 */
export function adaptEmailHtmlForDarkBackground(rawHtml: string): string {
    if (typeof window === 'undefined' || !rawHtml) return rawHtml;
    const html = sanitizeRichHtml(rawHtml);

    const container = document.createElement('div');
    container.innerHTML = html;

    container.querySelectorAll<HTMLElement>('[style], [bgcolor]').forEach((el) => {
        if (el.hasAttribute('bgcolor')) el.removeAttribute('bgcolor');

        if (el.style.backgroundColor) {
            const rgba = resolveToRgba(el.style.backgroundColor);
            if (rgba) {
                const [, , l] = rgbToHsl(rgba.r, rgba.g, rgba.b);
                if (l > BG_CLEAR_ABOVE) el.style.backgroundColor = 'transparent';
            }
        }

        if (el.style.color) {
            const rgba = resolveToRgba(el.style.color);
            if (rgba) {
                const [h, s, l] = rgbToHsl(rgba.r, rgba.g, rgba.b);
                if (l < TEXT_LIGHTEN_BELOW) {
                    const newLightness = Math.min(100 - l, 88);
                    const newSaturation = Math.max(s, 30);
                    el.style.color = `hsla(${h.toFixed(1)}, ${newSaturation.toFixed(0)}%, ${newLightness.toFixed(0)}%, ${rgba.a})`;
                }
            }
        }
    });

    return container.innerHTML;
}
