import { prisma } from '@/lib/db';
import { decryptSecret } from '@/lib/crypto';
import { uploadMedia } from '@/lib/whatsapp-media';

const GRAPH_VERSION = 'v21.0';
const GRAPH_BASE = `https://graph.facebook.com/${GRAPH_VERSION}`;

export interface SendWhatsAppAttachment {
    filename: string;
    contentType: string;
    contentBase64: string;
}

export interface SendWhatsAppParams {
    to: string; // wa_id, e.g. "15551234567" — no "+", no formatting
    text?: string;
    // Meta sends one media item per protocol message (unlike email's
    // multi-part MIME) — each attachment here becomes its own Graph API
    // call; the first carries `text` as its caption if both are present.
    attachments?: SendWhatsAppAttachment[];
}

export interface SendWhatsAppResult {
    sent: boolean;
    error?: string;
    // Only the last message's id — with multiple attachments, only that
    // one's delivery status is tracked. Acceptable v1 limitation, not
    // silently wrong: every attachment still genuinely sends.
    externalMessageId?: string;
}

type MediaCategory = 'image' | 'video' | 'audio' | 'document';

function mediaCategoryFor(contentType: string): MediaCategory {
    if (contentType.startsWith('image/')) return 'image';
    if (contentType.startsWith('video/')) return 'video';
    if (contentType.startsWith('audio/')) return 'audio';
    return 'document';
}

async function postMessage(
    phoneNumberId: string,
    accessToken: string,
    body: Record<string, unknown>
): Promise<{ sent: boolean; error?: string; externalMessageId?: string }> {
    const res = await fetch(`${GRAPH_BASE}/${phoneNumberId}/messages`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) {
        return { sent: false, error: data?.error?.message ?? `WhatsApp send failed (${res.status})` };
    }
    return { sent: true, externalMessageId: data?.messages?.[0]?.id };
}

/**
 * Sends a real WhatsApp message via the tenant's connected number (Meta
 * Graph API). Mirrors lib/smtp-send.ts's sendViaConnectedMailbox: same
 * purpose-first/fallback connection resolution, same never-throws
 * contract (the caller always gets {sent, error} back, never an
 * exception) so a failed WhatsApp send is handled identically to a
 * failed SMTP send by the composer route.
 */
export async function sendViaWhatsApp(
    tenantId: string,
    params: SendWhatsAppParams,
    purpose?: string
): Promise<SendWhatsAppResult> {
    const connection =
        (purpose &&
            (await prisma.whatsAppConnection.findFirst({
                where: { tenant_id: tenantId, status: 'CONNECTED', purpose },
                orderBy: { created_at: 'desc' },
            }))) ||
        (await prisma.whatsAppConnection.findFirst({
            where: { tenant_id: tenantId, status: 'CONNECTED' },
            orderBy: { created_at: 'desc' },
        }));

    if (!connection) {
        return { sent: false, error: 'No connected WhatsApp number — add one in Settings → WhatsApp.' };
    }

    const accessToken = decryptSecret(connection.access_token_encrypted);
    const attachments = params.attachments ?? [];

    try {
        if (attachments.length === 0) {
            return await postMessage(connection.phone_number_id, accessToken, {
                messaging_product: 'whatsapp',
                to: params.to,
                type: 'text',
                text: { body: params.text ?? '' },
            });
        }

        let lastResult: { sent: boolean; error?: string; externalMessageId?: string } | null = null;
        for (let i = 0; i < attachments.length; i++) {
            const attachment = attachments[i];
            const category = mediaCategoryFor(attachment.contentType);
            const { mediaId } = await uploadMedia(
                connection.phone_number_id,
                accessToken,
                Buffer.from(attachment.contentBase64, 'base64'),
                attachment.contentType,
                attachment.filename
            );

            lastResult = await postMessage(connection.phone_number_id, accessToken, {
                messaging_product: 'whatsapp',
                to: params.to,
                type: category,
                [category]: { id: mediaId, ...(i === 0 && params.text ? { caption: params.text } : {}) },
            });

            if (!lastResult.sent) return lastResult;
        }

        return lastResult!;
    } catch (error) {
        return { sent: false, error: error instanceof Error ? error.message : 'Unknown WhatsApp send error' };
    }
}
