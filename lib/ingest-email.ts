import { prisma } from '@/lib/db';
import { resolveDepartment, resolveAssignee, computeSlaDeadline } from '@/lib/automation';
import { createNotification } from '@/lib/notify';
import { allocateTicketNumber } from '@/lib/ticket-number';
import { recordActivity } from '@/lib/work-item-activity';
import { persistAttachment, type IncomingAttachment } from '@/lib/attachment-persist';
import { runTriageForEvent } from '@/lib/ai/run-triage-for-event';

export interface IngestEmailParams {
    external_message_id: string;
    external_thread_id: string;
    subject?: string | null;
    content?: string | null;
    content_html?: string | null;
    summary?: string | null;
    intent?: string | null;
    priority?: string | null;
    source?: string | null;
    from_address?: string | null;
    from_name?: string | null;
    // The original inbound email has no EmailMessage row of its own (see
    // schema comment on EmailAttachment) — its attachments persist
    // straight against the EmailEvent this call creates.
    attachments?: IncomingAttachment[];
}

/**
 * Single entry point for any email channel (real IMAP sync, a generic
 * webhook, a test script) to create an email_event, or append a reply to
 * an existing open one. Applies auto-routing (department + agent) and
 * computes the SLA deadline so every ingestion path — HTTP route or
 * background poller — behaves the same regardless of where the email
 * came from. Idempotent on external_message_id.
 *
 * Threading mirrors ingestInboundWhatsApp's shape: `external_thread_id`
 * (lib/imap-poll.ts derives it from the first entry of the References
 * header, falling back to the message's own id when there is none) is
 * the stable anchor for a whole conversation, the email equivalent of
 * WhatsApp's per-customer waId. A reply's external_thread_id equals the
 * root message's external_message_id, so looking up an open EmailEvent
 * by that value finds the ticket the reply belongs to.
 */
export async function ingestInboundEmail(tenantId: string, params: IngestEmailParams) {
    const { external_message_id, external_thread_id } = params;

    let openTicket = await prisma.emailEvent.findFirst({
        where: {
            tenant_id: tenantId,
            channel: 'EMAIL',
            external_thread_id,
            current_state: { not: 'handled' },
        },
        orderBy: { created_at: 'desc' },
    });

    if (openTicket) {
        // The ticket's own *original* message lives on the EmailEvent row
        // itself, not as an EmailMessage — so a redelivery of that exact
        // first message-id must be recognized here too, or it would
        // otherwise look like a brand-new reply and duplicate content
        // already captured by the event.
        if (openTicket.external_message_id === external_message_id) {
            return { event: openTicket, message: null, deduplicated: true as const };
        }

        const existingMessage = await prisma.emailMessage.findFirst({
            where: { email_event_id: openTicket.id, external_message_id },
        });
        if (existingMessage) {
            return { event: openTicket, message: existingMessage, deduplicated: true as const };
        }

        const reply = await prisma.emailMessage.create({
            data: {
                email_event_id: openTicket.id,
                direction: 'INBOUND',
                subject: params.subject,
                body_text: params.content,
                body_html: params.content_html,
                external_message_id,
            },
        });

        for (const attachment of params.attachments ?? []) {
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
                type: 'NEW_EMAIL',
                title: params.from_name || params.from_address || 'New message',
                body: params.subject ?? undefined,
                workItemId: openTicket.id,
            });
        }

        // Deliberately NOT triaged — same reasoning as WhatsApp's
        // reply-to-existing-ticket path (see ingest-whatsapp.ts):
        // runTriageForEvent reads the EmailEvent's *original* content,
        // not this new reply, so re-firing it here would triage stale
        // text instead of what the customer just said.
        return { event: openTicket, message: reply, deduplicated: false as const };
    }

    const existing = await prisma.emailEvent.findUnique({
        where: { tenant_id_external_message_id: { tenant_id: tenantId, external_message_id } },
    });
    if (existing) {
        return { event: existing, message: null, deduplicated: true as const };
    }

    const routingText = `${params.subject ?? ''} ${params.content ?? ''}`;
    const departmentId = await resolveDepartment(tenantId, routingText);
    const assignedUserId = await resolveAssignee(tenantId, departmentId);
    const slaDeadline = computeSlaDeadline(params.priority ?? 'medium');

    const event = await prisma.$transaction(async (tx) => {
        const ticketNumber = await allocateTicketNumber(tx, tenantId);
        return tx.emailEvent.create({
            data: {
                tenant_id: tenantId,
                external_message_id,
                external_thread_id,
                ticket_number: ticketNumber,
                subject: params.subject,
                content: params.content,
                content_html: params.content_html ?? null,
                summary: params.summary,
                intent: params.intent,
                priority: params.priority ?? 'medium',
                source: params.source ?? 'email',
                from_address: params.from_address ?? null,
                from_name: params.from_name ?? null,
                department_id: departmentId,
                assigned_user_id: assignedUserId,
                sla_deadline: slaDeadline,
                current_state: 'queued',
                // Explicit, not omitted: the column's own DB default is
                // 'ai', which would mislabel every ticket as AI-handled
                // the instant it's created, before anyone or anything has
                // actually responded. Nothing has handled this yet.
                handled_by: null,
            },
        });
    });

    await recordActivity({
        tenantId,
        emailEventId: event.id,
        action: 'created',
        toValue: `TKT-${event.ticket_number}`,
        reason: assignedUserId ? 'Received and auto-assigned' : 'Received',
    });

    for (const attachment of params.attachments ?? []) {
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
            type: 'NEW_EMAIL',
            title: params.from_name || params.from_address || 'New message',
            body: event.subject ?? undefined,
            workItemId: event.id,
        });
    }

    // Fire-and-forget, deliberately not awaited: triage (a live model
    // call, and possibly a live send) must never block or fail the act
    // of recording an inbound message. Its own error boundary here means
    // a triage failure surfaces in logs, never as an ingestion failure.
    runTriageForEvent(event.id, tenantId).catch((error) => {
        console.error('AI triage failed for event', event.id, error);
    });

    return { event, message: null, deduplicated: false as const };
}
