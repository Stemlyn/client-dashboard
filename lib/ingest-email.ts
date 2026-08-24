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
 * webhook, a test script) to create an email_event. Applies auto-routing
 * (department + agent) and computes the SLA deadline so every ingestion
 * path — HTTP route or background poller — behaves the same regardless of
 * where the email came from. Idempotent on external_message_id.
 */
export async function ingestInboundEmail(tenantId: string, params: IngestEmailParams) {
    const { external_message_id, external_thread_id } = params;

    const existing = await prisma.emailEvent.findUnique({
        where: { tenant_id_external_message_id: { tenant_id: tenantId, external_message_id } },
    });
    if (existing) {
        return { event: existing, deduplicated: true as const };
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

    return { event, deduplicated: false as const };
}
