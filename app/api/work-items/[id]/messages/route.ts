import { prisma } from '@/lib/db';
import { sendViaConnectedMailbox } from '@/lib/smtp-send';
import { sendViaWhatsApp } from '@/lib/whatsapp-send';
import { purposeForDepartment } from '@/lib/automation';
import { persistAttachment, type IncomingAttachment } from '@/lib/attachment-persist';
import { recordActivity } from '@/lib/work-item-activity';
import { isWithin24hWindow } from '@/lib/whatsapp-window';
import { getSessionUser } from '@/core/auth/session';

/**
 * POST /api/work-items/:id/messages
 *
 * Creates a message on a work item's thread. For direction=OUTBOUND, this
 * attempts a real send — via the tenant's connected mailbox (lib/smtp-send.ts)
 * for an EMAIL-channel ticket, or via Meta's Graph API (lib/whatsapp-send.ts)
 * for a WHATSAPP-channel one — if nothing is connected, or the send fails,
 * the message is still saved but honestly marked as not sent, never faked.
 * INTERNAL_NOTE and DRAFT never attempt to send, on either channel.
 * Attachments are persisted to storage regardless of direction, so a
 * failed send or a saved draft never loses the file.
 */
export async function POST(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { id } = await params;
        const sessionUser = await getSessionUser();
        if (!sessionUser || !sessionUser.tenant_id) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const tenantId = sessionUser.tenant_id;

        const body = await request.json();
        const { direction, to_addresses, cc_addresses, bcc_addresses, subject, body_text, body_html, attachments } = body;

        if (!direction || !['OUTBOUND', 'INTERNAL_NOTE', 'DRAFT'].includes(direction)) {
            return Response.json({ error: 'direction must be OUTBOUND, INTERNAL_NOTE, or DRAFT' }, { status: 400 });
        }
        // Drafts may be saved empty (recipients-only, body-only, or nothing
        // at all) — only a message actually leaving the system needs content.
        if (direction !== 'DRAFT' && !body_text) {
            return Response.json({ error: 'body_text is required' }, { status: 400 });
        }

        const event = await prisma.emailEvent.findUnique({
            where: { id },
            include: { department: true, messages: { select: { direction: true, created_at: true } } },
        });
        if (!event) {
            return Response.json({ error: 'Work item not found' }, { status: 404 });
        }

        const incomingAttachments: IncomingAttachment[] = Array.isArray(attachments) ? attachments : [];
        const isWhatsApp = event.channel === 'WHATSAPP';

        let sendResult: { sent: boolean; error?: string; externalMessageId?: string } | null = null;
        // WhatsApp has no free-text To/Cc/Bcc/Subject — the recipient is
        // always the ticket's own contact, resolved server-side so a
        // tampered request body can't redirect a send to a different
        // wa_id than the one this ticket actually belongs to.
        const resolvedTo = isWhatsApp ? event.from_address : to_addresses;

        if (direction === 'OUTBOUND') {
            if (!resolvedTo) {
                return Response.json({ error: isWhatsApp ? 'This ticket has no WhatsApp contact to reply to' : 'to_addresses is required to send' }, { status: 400 });
            }

            if (isWhatsApp) {
                const window = isWithin24hWindow(event);
                if (!window.withinWindow) {
                    return Response.json(
                        { error: '24-hour window closed — free-form replies aren\'t allowed until the customer messages again.' },
                        { status: 422 }
                    );
                }
                sendResult = await sendViaWhatsApp(
                    tenantId,
                    { to: resolvedTo, text: body_text, attachments: incomingAttachments.length ? incomingAttachments : undefined },
                    purposeForDepartment(event.department?.name)
                );
            } else {
                sendResult = await sendViaConnectedMailbox(
                    tenantId,
                    {
                        to: resolvedTo,
                        cc: cc_addresses || undefined,
                        bcc: bcc_addresses || undefined,
                        subject: subject || event.subject || '(no subject)',
                        text: body_text,
                        html: body_html || undefined,
                        attachments: incomingAttachments.length ? incomingAttachments : undefined,
                    },
                    purposeForDepartment(event.department?.name)
                );
            }
        }

        const message = await prisma.emailMessage.create({
            data: {
                email_event_id: id,
                direction,
                to_addresses: isWhatsApp ? resolvedTo || null : to_addresses || null,
                cc_addresses: isWhatsApp ? null : cc_addresses || null,
                bcc_addresses: isWhatsApp ? null : bcc_addresses || null,
                subject: isWhatsApp ? null : subject || null,
                body_text: body_text || null,
                body_html: isWhatsApp ? null : body_html || null,
                sent_at: sendResult?.sent ? new Date() : null,
                external_message_id: sendResult?.externalMessageId ?? null,
                delivery_status: isWhatsApp && sendResult?.sent ? 'SENT' : null,
            },
        });

        for (const attachment of incomingAttachments) {
            await persistAttachment({ emailMessageId: message.id }, attachment);
        }

        // A real response just went out — move the work item into
        // "responded" so the SLA outcome freezes at this moment instead of
        // continuing to compare against the wall clock. Resolution
        // ('handled') outranks this; don't reopen a closed item. This route
        // is the only place a reply actually gets sent, and it's always a
        // human composing it here — there's no AI auto-send pipeline wired
        // up yet — so a successful send is unambiguously human-handled.
        if (direction === 'OUTBOUND' && sendResult?.sent && event.current_state !== 'handled') {
            await prisma.emailEvent.update({
                where: { id },
                data: { current_state: 'responded', handled_by: 'human' },
            });
            await recordActivity({
                tenantId,
                emailEventId: id,
                actorUserId: sessionUser.id,
                action: 'status_changed',
                fromValue: event.current_state,
                toValue: 'responded',
                reason: 'Reply sent',
            });
        }

        return Response.json(
            {
                data: message,
                sent: sendResult?.sent ?? null,
                sendError: sendResult?.error ?? null,
            },
            { status: 201 }
        );
    } catch (error) {
        console.error('Create work item message error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
