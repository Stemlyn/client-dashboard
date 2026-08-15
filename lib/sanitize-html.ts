import DOMPurify from 'dompurify';

// DOMPurify controls which attribute *names* are allowed, not what's inside
// them — allowing `style` (needed for real signature layout: width, color,
// borders) says nothing about which CSS *properties* that style string may
// set. `position` is the dangerous one: a `position: fixed` block from a
// message body escapes every wrapper (none of them establish a containing
// block via transform/filter/will-change) and paints over the whole
// viewport — a real email could impersonate a "session expired" prompt
// over an agent's own dashboard. `z-index` is only meaningful alongside a
// position value, so it rides along with no legitimate signature use lost.
const DANGEROUS_STYLE_PROPS = /(?:^|;)\s*(position|z-index)\s*:[^;]*/gi;
let hooksRegistered = false;

function registerHooksOnce() {
    if (hooksRegistered) return;
    hooksRegistered = true;
    DOMPurify.addHook('uponSanitizeAttribute', (_node, data) => {
        if (data.attrName === 'style' && data.attrValue) {
            data.attrValue = data.attrValue.replace(DANGEROUS_STYLE_PROPS, '');
        }
    });
}

/**
 * Sanitizes rich-text HTML before it's ever injected into the DOM as raw
 * markup — composed message bodies and signatures are user-authored
 * content and must not be trusted as-is, especially once real inbound
 * email lands here later.
 */
export function sanitizeRichHtml(html: string): string {
    if (typeof window === 'undefined') return '';
    registerHooksOnce();
    return DOMPurify.sanitize(html, {
        // 'img' matters for real inbound mail — signature logos and social
        // icons are ordinary <img> tags (data: URIs or https:// links, seen
        // in real ingested mail), not something exotic to special-case.
        // Dropping the tag entirely (the previous behavior) didn't make
        // images fail safely, it silently deleted them.
        //
        // 'table'/'tr'/'td' matter for the same reason: real signature
        // generators (Outlook, most corporate templates) lay out the
        // name/contact block next to the logo using an HTML table, because
        // that's the one layout technique that renders consistently across
        // email clients — DOMPurify doesn't fail safe when a tag isn't
        // allowed, it unwraps it and keeps the children, which silently
        // collapses a side-by-side signature into a stacked one. Confirmed
        // against real stored mail: the table markup was there all along.
        ALLOWED_TAGS: [
            'p', 'br', 'b', 'strong', 'i', 'em', 'u', 'ul', 'ol', 'li', 'a', 'blockquote', 'div', 'span', 'img',
            'table', 'thead', 'tbody', 'tr', 'td', 'th',
        ],
        ALLOWED_ATTR: [
            'href', 'target', 'rel', 'src', 'alt', 'width', 'height', 'style',
            'colspan', 'rowspan', 'align', 'valign', 'cellpadding', 'cellspacing', 'border', 'bgcolor',
        ],
    });
}
