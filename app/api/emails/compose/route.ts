import { randomUUID } from 'crypto';
import { prisma } from '@/lib/db';
import { resolveDepartment, computeSlaDeadline, purposeForDepartment } from '@/lib/automation';
import { sendViaConnectedMailbox } from '@/lib/smtp-send';
import { persistAttachment, type IncomingAttachment } from '@/lib/attachment-persist';
import { allocateTicketNumber } from '@/lib/ticket-number';
import { recordActivity } from '@/lib/work-item-activity';
import { getSessionUser } from '@/core/auth/session';

/**
 * POST /api/emails/compose
 *
 * The one entry point for an agent starting a brand-new conversation (not
 * a reply to something inbound). Creates the work item and its first
 * message together, atomically — everything after this reuses the normal
 * /api/work-items/:id/messages routes exactly as if the item always
 * existed. Same routing/SLA/send logic as any other message; nothing
 * here is a separate code path pretending to be simpler than it is.
 */
export async function POST(request: Request) {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser || !sessionUser.tenant_id) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const tenantId = sessionUser.tenant_id;
        const userId = sessionUser.id;

        const body = await request.json();
        const { direction, to_addresses, cc_addresses, bcc_addresses, subject, body_text, body_html, attachments, priority } = body;

        if (!direction || !['OUTBOUND', 'DRAFT'].includes(direction)) {
            return Response.json({ error: 'direction must be OUTBOUND or DRAFT' }, { status: 400 });
        }
        if (direction !== 'DRAFT' && !body_text) {
            return Response.json({ error: 'body_text is required' }, { status: 400 });
        }
        if (direction === 'OUTBOUND' && !to_addresses) {
            return Response.json({ error: 'to_addresses is required to send' }, { status: 400 });
        }

        const finalPriority = ['critical', 'high', 'medium', 'low'].includes(priority) ? priority : 'medium';
        const departmentId = await resolveDepartment(tenantId, `${subject ?? ''} ${body_text ?? ''}`);
        const department = departmentId ? await prisma.department.findUnique({ where: { id: departmentId } }) : null;
        const slaDeadline = computeSlaDeadline(finalPriority);
        const incomingAttachments: IncomingAttachment[] = Array.isArray(attachments) ? attachments : [];

        let sendResult: { sent: boolean; error?: string } | null = null;
        if (direction === 'OUTBOUND') {
            sendResult = await sendViaConnectedMailbox(
                tenantId,
                {
                    to: to_addresses,
                    cc: cc_addresses || undefined,
                    bcc: bcc_addresses || undefined,
                    subject: subject || '(no subject)',
                    text: body_text,
                    html: body_html || undefined,
                    attachments: incomingAttachments.length ? incomingAttachments : undefined,
                },
                purposeForDepartment(department?.name)
            );
        }

        // content stays null — this distinguishes an agent-started thread
        // from an ingested one, so the UI never synthesizes a fake inbound
        // "original message" that was never actually received.
        const event = await prisma.$transaction(async (tx) => {
            const ticketNumber = await allocateTicketNumber(tx, tenantId);
            return tx.emailEvent.create({
                data: {
                    tenant_id: tenantId,
                    external_message_id: `agent-compose-${randomUUID()}`,
                    external_thread_id: `agent-compose-${randomUUID()}`,
                    ticket_number: ticketNumber,
                    subject: subject || '(no subject)',
                    content: null,
                    source: 'compose',
                    priority: finalPriority,
                    department_id: departmentId,
                    assigned_user_id: userId,
                    sla_deadline: slaDeadline,
                    current_state: direction === 'OUTBOUND' && sendResult?.sent ? 'responded' : 'queued',
                },
            });
        });

        await recordActivity({
            tenantId,
            emailEventId: event.id,
            actorUserId: userId,
            action: 'created',
            toValue: `TKT-${event.ticket_number}`,
            reason: 'Started by an agent',
        });

        const message = await prisma.emailMessage.create({
            data: {
                email_event_id: event.id,
                direction,
                to_addresses: to_addresses || null,
                cc_addresses: cc_addresses || null,
                bcc_addresses: bcc_addresses || null,
                subject: subject || null,
                body_text: body_text || null,
                body_html: body_html || null,
                sent_at: sendResult?.sent ? new Date() : null,
            },
        });

        for (const attachment of incomingAttachments) {
            await persistAttachment({ emailMessageId: message.id }, attachment);
        }

        return Response.json(
            {
                data: { workItemId: event.id, message },
                sent: sendResult?.sent ?? null,
                sendError: sendResult?.error ?? null,
            },
            { status: 201 }
        );
    } catch (error) {
        console.error('Compose email error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
