import { prisma } from '@/lib/db';
import { persistAttachment, deleteAttachment, type IncomingAttachment } from '@/lib/attachment-persist';

/**
 * PATCH /api/work-items/:id/messages/:messageId
 *
 * Updates an existing DRAFT in place — reopening and editing a draft
 * should not create a second row. Only DRAFT rows are editable; sent
 * messages and internal notes are history, not drafts.
 */
export async function PATCH(
    request: Request,
    { params }: { params: Promise<{ id: string; messageId: string }> }
) {
    try {
        const { id, messageId } = await params;
        const message = await prisma.emailMessage.findUnique({ where: { id: messageId } });

        if (!message || message.email_event_id !== id) {
            return Response.json({ error: 'Message not found' }, { status: 404 });
        }
        if (message.direction !== 'DRAFT') {
            return Response.json({ error: 'Only drafts can be edited' }, { status: 400 });
        }

        const body = await request.json();
        const {
            to_addresses,
            cc_addresses,
            bcc_addresses,
            subject,
            body_text,
            body_html,
            addAttachments,
            removeAttachmentIds,
        } = body;

        const updated = await prisma.emailMessage.update({
            where: { id: messageId },
            data: {
                ...(to_addresses !== undefined ? { to_addresses: to_addresses || null } : {}),
                ...(cc_addresses !== undefined ? { cc_addresses: cc_addresses || null } : {}),
                ...(bcc_addresses !== undefined ? { bcc_addresses: bcc_addresses || null } : {}),
                ...(subject !== undefined ? { subject: subject || null } : {}),
                ...(body_text !== undefined ? { body_text: body_text || null } : {}),
                ...(body_html !== undefined ? { body_html: body_html || null } : {}),
            },
        });

        for (const attachmentId of (removeAttachmentIds as string[] | undefined) ?? []) {
            await deleteAttachment(attachmentId);
        }
        for (const attachment of (addAttachments as IncomingAttachment[] | undefined) ?? []) {
            await persistAttachment({ emailMessageId: messageId }, attachment);
        }

        return Response.json({ data: updated });
    } catch (error) {
        console.error('Update draft error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}

/**
 * DELETE /api/work-items/:id/messages/:messageId
 *
 * Only DRAFT rows can be deleted — sent messages and internal notes are
 * permanent thread history.
 */
export async function DELETE(
    request: Request,
    { params }: { params: Promise<{ id: string; messageId: string }> }
) {
    try {
        const { id, messageId } = await params;
        const message = await prisma.emailMessage.findUnique({
            where: { id: messageId },
            include: { attachments: true },
        });

        if (!message || message.email_event_id !== id) {
            return Response.json({ error: 'Message not found' }, { status: 404 });
        }
        if (message.direction !== 'DRAFT') {
            return Response.json({ error: 'Only drafts can be deleted' }, { status: 400 });
        }

        for (const attachment of message.attachments) {
            await deleteAttachment(attachment.id);
        }
        await prisma.emailMessage.delete({ where: { id: messageId } });

        return Response.json({ data: { id: messageId } });
    } catch (error) {
        console.error('Delete draft error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
