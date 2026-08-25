import { prisma } from '@/lib/db';
import { resolveDepartment, resolveAssignee, computeSlaDeadline } from '@/lib/automation';
import { createNotification } from '@/lib/notify';
import { allocateTicketNumber } from '@/lib/ticket-number';
import { recordActivity } from '@/lib/work-item-activity';
import { persistAttachment, type IncomingAttachment } from '@/lib/attachment-persist';
import { downloadMedia } from '@/lib/whatsapp-media';
import { runTriageForEvent } from '@/lib/ai/run-triage-for-event';

export interface IngestWhatsAppMedia {
    id: string;
    mimeType: string;
    type: 'image' | 'document' | 'audio' | 'video' | 'sticker';
    filename?: string | null;
    caption?: string | null;
}

export interface IngestWhatsAppMessage {
    wamid: string; // Meta's message id — dedup key
    waId: string; // customer's stable per-business id (phone number, no "+")
    fromName?: string | null;
    type: string; // text | image | document | audio | video | location | contacts | interactive | reaction | sticker | ...
    text?: string | null;
    media?: IngestWhatsAppMedia | null;
    raw: unknown; // full Meta message fragment — stashed into metadata for unsupported types
}

export interface IngestWhatsAppParams {
    connectionId: string;
    phoneNumberId: string;
    displayPhoneNumber: string;
    accessToken: string; // decrypted, for media downloads
    message: IngestWhatsAppMessage;
}

/**
 * Unsupported types get a bracketed placeholder in `content` so nothing
 * is silently dropped and search/routing keywords still have something
 * readable to match against — the raw Meta fragment is kept in
 * `metadata` (unused Json field) so a future proper-rendering pass has
 * real data to work from without a backfill.
 */
function extractContent(message: IngestWhatsAppMessage): { content: string; metadata: unknown } {
    switch (message.type) {
        case 'text':
            return { content: message.text ?? '', metadata: null };
        case 'image':
            return { content: message.media?.caption || '[Sent a photo]', metadata: null };
        case 'video':
            return { content: message.media?.caption || '[Sent a video]', metadata: null };
        case 'audio':
            return { content: '[Sent an audio message]', metadata: null };
        case 'document':
            return { content: message.media?.caption || `[Sent a document: ${message.media?.filename ?? 'file'}]`, metadata: null };
        case 'sticker':
            return { content: '[Sent a sticker]', metadata: message.raw };
        case 'location':
            return { content: '[Shared a location]', metadata: message.raw };
        case 'contacts':
            return { content: '[Shared a contact card]', metadata: message.raw };
        case 'reaction': {
            const emoji = (message.raw as { reaction?: { emoji?: string } })?.reaction?.emoji;
            return { content: emoji ? `[Reacted: ${emoji}]` : '[Reacted]', metadata: message.raw };
        }
        case 'interactive': {
            const interactive = (message.raw as { interactive?: { button_reply?: { title?: string }; list_reply?: { title?: string } } })?.interactive;
            const title = interactive?.button_reply?.title || interactive?.list_reply?.title;
            return { content: title ?? '[Sent an interactive reply]', metadata: message.raw };
        }
        default:
            return { content: `[Unsupported message type: ${message.type}]`, metadata: message.raw };
    }
}

async function resolveAttachment(message: IngestWhatsAppMessage, accessToken: string): Promise<IncomingAttachment | null> {
    if (!message.media) return null;
    const { buffer, mimeType } = await downloadMedia(message.media.id, accessToken, message.media.type);
    return {
        filename: message.media.filename || `${message.type}-${message.media.id}`,
        contentType: mimeType,
        contentBase64: buffer.toString('base64'),
    };
}

/**
 * Single entry point for the WhatsApp webhook to turn an inbound message
 * into either a new ticket or a reply on an existing open one. Unlike
 * email (where every inbound message always starts a new EmailEvent —
 * IMAP polling never threads onto an existing ticket), WhatsApp needs
 * real conversation threading: a second message from the same customer
 * lands on their most recent still-open ticket, not a new one.
 */
export async function ingestInboundWhatsApp(tenantId: string, params: IngestWhatsAppParams) {
    const { message } = params;
    const { content, metadata } = extractContent(message);

    let attachment: IncomingAttachment | null = null;
    try {
        attachment = await resolveAttachment(message, params.accessToken);
    } catch (error) {
        // A media fetch failing (expired ~5min link, oversized file) must
        // not lose the message itself — it still lands as a ticket/reply
        // with a note that the attachment couldn't be retrieved.
        console.error('WhatsApp media fetch failed:', error);
    }
    const contentWithMediaNote = attachment ? content : message.media ? `${content} (attachment unavailable)` : content;

    let openTicket = await prisma.emailEvent.findFirst({
        where: {
            tenant_id: tenantId,
            channel: 'WHATSAPP',
            external_thread_id: message.waId,
            current_state: { not: 'handled' },
        },
        orderBy: { created_at: 'desc' },
    });

    if (openTicket) {
        // The ticket's own *original* message lives on the EmailEvent row
        // itself, not as an EmailMessage — so a redelivery of that exact
        // first wamid must be recognized here too, or it would otherwise
        // look like a brand-new reply and duplicate content already
        // captured by the event.
        if (openTicket.external_message_id === message.wamid) {
            return { event: openTicket, message: null, deduplicated: true as const };
        }

        const existingMessage = await prisma.emailMessage.findFirst({
            where: { email_event_id: openTicket.id, external_message_id: message.wamid },
        });
        if (existingMessage) {
            return { event: openTicket, message: existingMessage, deduplicated: true as const };
        }

        const reply = await prisma.emailMessage.create({
            data: {
                email_event_id: openTicket.id,
                direction: 'INBOUND',
                body_text: contentWithMediaNote,
                external_message_id: message.wamid,
            },
        });

        if (attachment) {
            await persistAttachment({ emailMessageId: reply.id }, attachment);
        }

        // A new inbound message on an already-responded ticket means the
        // conversation is active again — bring it back into the working
        // queue instead of leaving it parked under a stale status. Reread
        // into openTicket so the object this function returns reflects
        // the update, not the pre-update snapshot fetched above.
        if (openTicket.current_state === 'responded') {
            openTicket = await prisma.emailEvent.update({ where: { id: openTicket.id }, data: { current_state: 'needs_attention' } });
        }

        // Deliberately NOT converted to getSessionUser() — this is a fallback
        // default notification target for background-triggered ingestion, not
        // "who is making this request." There is no request session here.
        const notifyUserId = openTicket.assigned_user_id ?? process.env.NEXT_PUBLIC_MOCK_USER_ID;
        if (notifyUserId) {
            await createNotification({
                tenantId,
                userId: notifyUserId,
                type: 'NEW_WHATSAPP',
                title: message.fromName || `+${message.waId}`,
                body: contentWithMediaNote,
                workItemId: openTicket.id,
            });
        }

        return { event: openTicket, message: reply, deduplicated: false as const };
    }

    const existingEvent = await prisma.emailEvent.findUnique({
        where: { tenant_id_external_message_id: { tenant_id: tenantId, external_message_id: message.wamid } },
    });
    if (existingEvent) {
        return { event: existingEvent, message: null, deduplicated: true as const };
    }

    const departmentId = await resolveDepartment(tenantId, content);
    const assignedUserId = await resolveAssignee(tenantId, departmentId);
    const slaDeadline = computeSlaDeadline('medium');

    const event = await prisma.$transaction(async (tx) => {
        const ticketNumber = await allocateTicketNumber(tx, tenantId);
        return tx.emailEvent.create({
            data: {
                tenant_id: tenantId,
                external_message_id: message.wamid,
                external_thread_id: message.waId,
                ticket_number: ticketNumber,
                channel: 'WHATSAPP',
                subject: null,
                content: contentWithMediaNote,
                content_html: null,
                metadata: metadata ? (metadata as object) : undefined,
                priority: 'medium',
                source: params.displayPhoneNumber,
                from_address: message.waId,
                from_name: message.fromName ?? null,
                department_id: departmentId,
                assigned_user_id: assignedUserId,
                sla_deadline: slaDeadline,
                current_state: 'queued',
            },
        });
    });

    await recordActivity({
        tenantId,
        emailEventId: event.id,
        action: 'created',
        toValue: `TKT-${event.ticket_number}`,
        reason: assignedUserId ? 'Received via WhatsApp and auto-assigned' : 'Received via WhatsApp',
    });

    if (attachment) {
        await persistAttachment({ emailEventId: event.id }, attachment);
    }

    // Deliberately NOT converted to getSessionUser() — this is a fallback
    // default notification target for background-triggered ingestion, not
    // "who is making this request." There is no request session here.
    const notifyUserId = assignedUserId ?? process.env.NEXT_PUBLIC_MOCK_USER_ID;
    if (notifyUserId) {
        await createNotification({
            tenantId,
            userId: notifyUserId,
            type: 'NEW_WHATSAPP',
            title: message.fromName || `+${message.waId}`,
            body: contentWithMediaNote,
            workItemId: event.id,
        });
    }

    // Fire-and-forget, deliberately not awaited — same reasoning as
    // ingest-email.ts. Deliberately NOT added to the earlier
    // reply-to-existing-ticket branch in this same file (see this task's
    // scoping note above) — only new-ticket creation triages.
    runTriageForEvent(event.id, tenantId).catch((error) => {
        console.error('AI triage failed for event', event.id, error);
    });

    return { event, message: null, deduplicated: false as const };
}
