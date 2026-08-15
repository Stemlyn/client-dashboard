const GRAPH_VERSION = 'v21.0';
const GRAPH_BASE = `https://graph.facebook.com/${GRAPH_VERSION}`;

// Meta's per-type media size limits (bytes) — reject before spending a
// download round-trip on something that was never going to be usable.
export const MEDIA_SIZE_LIMITS: Record<string, number> = {
    image: 5 * 1024 * 1024,
    audio: 16 * 1024 * 1024,
    video: 16 * 1024 * 1024,
    document: 100 * 1024 * 1024,
    sticker: 500 * 1024,
};

export interface UploadMediaResult {
    mediaId: string;
}

export interface DownloadMediaResult {
    buffer: Buffer;
    mimeType: string;
}

/** Uploads a file to Meta ahead of an outbound media send — a send call
 *  references the returned mediaId, it never carries bytes inline. */
export async function uploadMedia(
    phoneNumberId: string,
    accessToken: string,
    buffer: Buffer,
    mimeType: string,
    filename: string
): Promise<UploadMediaResult> {
    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('file', new Blob([new Uint8Array(buffer)], { type: mimeType }), filename);

    const res = await fetch(`${GRAPH_BASE}/${phoneNumberId}/media`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}` },
        body: form,
    });

    const data = await res.json();
    if (!res.ok || !data.id) {
        throw new Error(data?.error?.message ?? `WhatsApp media upload failed (${res.status})`);
    }
    return { mediaId: data.id };
}

/**
 * Inbound media messages only carry a mediaId — the bytes must be fetched
 * in two steps: resolve the short-lived (~5 min) CDN URL + declared size,
 * reject anything over Meta's limit before downloading, then fetch the
 * bytes (still Bearer-authed — the CDN URL isn't public).
 */
export async function downloadMedia(
    mediaId: string,
    accessToken: string,
    expectedType?: string
): Promise<DownloadMediaResult> {
    const metaRes = await fetch(`${GRAPH_BASE}/${mediaId}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
    });
    const meta = await metaRes.json();
    if (!metaRes.ok || !meta.url) {
        throw new Error(meta?.error?.message ?? `WhatsApp media lookup failed (${metaRes.status})`);
    }

    const limit = expectedType ? MEDIA_SIZE_LIMITS[expectedType] : undefined;
    if (limit && typeof meta.file_size === 'number' && meta.file_size > limit) {
        throw new Error(`Attachment too large (${meta.file_size} bytes, limit ${limit})`);
    }

    const fileRes = await fetch(meta.url, {
        headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!fileRes.ok) {
        throw new Error(`WhatsApp media download failed (${fileRes.status}) — the ~5 minute link may have expired`);
    }
    const arrayBuffer = await fileRes.arrayBuffer();

    return { buffer: Buffer.from(arrayBuffer), mimeType: meta.mime_type ?? 'application/octet-stream' };
}
