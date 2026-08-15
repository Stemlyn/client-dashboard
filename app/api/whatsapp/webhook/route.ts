import { prisma } from '@/lib/db';
import { decryptSecret } from '@/lib/crypto';
import { verifyWebhookChallenge, verifyWebhookSignature } from '@/lib/whatsapp-webhook-verify';
import { ingestInboundWhatsApp, type IngestWhatsAppMedia } from '@/lib/ingest-whatsapp';

interface MetaMediaFragment {
    id: string;
    mime_type: string;
    filename?: string;
    caption?: string;
}

interface MetaMessage {
    from: string;
    id: string;
    timestamp: string;
    type: string;
    text?: { body: string };
    image?: MetaMediaFragment;
    video?: MetaMediaFragment;
    audio?: MetaMediaFragment;
    document?: MetaMediaFragment;
    sticker?: MetaMediaFragment;
    [key: string]: unknown;
}

interface MetaStatus {
    id: string;
    status: 'sent' | 'delivered' | 'read' | 'failed';
    recipient_id: string;
    timestamp: string;
}

interface MetaChangeValue {
    messaging_product: string;
    metadata: { display_phone_number: string; phone_number_id: string };
    contacts?: { profile: { name?: string }; wa_id: string }[];
    messages?: MetaMessage[];
    statuses?: MetaStatus[];
    errors?: { title: string; message?: string }[];
}

const DELIVERY_STATUS_MAP: Record<MetaStatus['status'], string> = {
    sent: 'SENT',
    delivered: 'DELIVERED',
    read: 'READ',
    failed: 'FAILED',
};

const MEDIA_TYPES = ['image', 'video', 'audio', 'document', 'sticker'] as const;

function extractMedia(message: MetaMessage): IngestWhatsAppMedia | null {
    const type = MEDIA_TYPES.find((t) => t === message.type);
    if (!type) return null;
    const fragment = message[type] as MetaMediaFragment | undefined;
    if (!fragment) return null;
    return {
        id: fragment.id,
        mimeType: fragment.mime_type,
        type,
        filename: fragment.filename ?? null,
        caption: fragment.caption ?? null,
    };
}

async function handleMessages(value: MetaChangeValue, connection: { id: string; tenant_id: string; phone_number_id: string; access_token_encrypted: string }) {
    if (!value.messages?.length) return;

    const accessToken = decryptSecret(connection.access_token_encrypted);

    for (const message of value.messages) {
        const contact = value.contacts?.find((c) => c.wa_id === message.from);
        await ingestInboundWhatsApp(connection.tenant_id, {
            connectionId: connection.id,
            phoneNumberId: connection.phone_number_id,
            displayPhoneNumber: value.metadata.display_phone_number,
            accessToken,
            message: {
                wamid: message.id,
                waId: message.from,
                fromName: contact?.profile?.name ?? null,
                type: message.type,
                text: message.type === 'text' ? message.text?.body ?? '' : null,
                media: extractMedia(message),
                raw: message,
            },
        });
    }

    await prisma.whatsAppConnection.update({ where: { id: connection.id }, data: { last_synced_at: new Date() } }).catch(() => {});
}

async function handleStatuses(value: MetaChangeValue) {
    if (!value.statuses?.length) return;

    for (const status of value.statuses) {
        await prisma.emailMessage
            .updateMany({
                where: { external_message_id: status.id },
                data: { delivery_status: DELIVERY_STATUS_MAP[status.status] },
            })
            .catch((error) => console.error('WhatsApp status update failed:', error));
    }
}

// Meta's one-time handshake when the callback URL is registered in the App
// dashboard — must echo the raw challenge as plain text, never JSON.
export async function GET(request: Request) {
    const url = new URL(request.url);
    const challenge = verifyWebhookChallenge(
        url.searchParams.get('hub.mode'),
        url.searchParams.get('hub.verify_token'),
        url.searchParams.get('hub.challenge')
    );
    if (challenge === null) {
        return new Response('Forbidden', { status: 403 });
    }
    return new Response(challenge, { status: 200 });
}

export async function POST(request: Request) {
    // Signature verification needs the exact bytes Meta signed — read as
    // text before any JSON parsing, never re-serialize and compare that.
    const rawBody = await request.text();
    if (!verifyWebhookSignature(rawBody, request.headers.get('x-hub-signature-256'))) {
        return new Response('Invalid signature', { status: 401 });
    }

    let payload: { object?: string; entry?: { id: string; changes: { value: MetaChangeValue; field: string }[] }[] };
    try {
        payload = JSON.parse(rawBody);
    } catch {
        return new Response('Invalid JSON', { status: 400 });
    }

    for (const entry of payload.entry ?? []) {
        for (const change of entry.changes ?? []) {
            const value = change.value;
            if (!value?.metadata?.phone_number_id) continue;

            // Meta's payload — not the app's usual mock-tenant shortcut —
            // is what determines which tenant this belongs to.
            const connection = await prisma.whatsAppConnection.findFirst({
                where: { phone_number_id: value.metadata.phone_number_id },
            });
            if (!connection) {
                console.error('WhatsApp webhook: no connection for phone_number_id', value.metadata.phone_number_id);
                continue;
            }

            if (value.errors?.length) {
                console.error('WhatsApp webhook reported errors:', value.errors);
            }

            await handleMessages(value, connection).catch((error) => console.error('WhatsApp message ingestion failed:', error));
            await handleStatuses(value).catch((error) => console.error('WhatsApp status handling failed:', error));
        }
    }

    return Response.json({ received: true });
}
