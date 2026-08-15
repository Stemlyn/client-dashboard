import { randomUUID } from 'crypto';
import { prisma } from '@/lib/db';
import { storage } from '@/lib/storage';

export interface IncomingAttachment {
    filename: string;
    contentType: string;
    contentBase64: string;
}

/** A reply/note/draft attaches to its EmailMessage row; the original
 *  inbound email (which has no EmailMessage row — see schema comment on
 *  EmailAttachment) attaches directly to its EmailEvent instead. */
export type AttachmentTarget = { emailMessageId: string } | { emailEventId: string };

/**
 * Decodes a base64 attachment payload, writes the bytes to storage, and
 * creates the EmailAttachment row. Used by message create/update and by
 * inbound IMAP ingestion, so an attachment never ends up recorded without
 * real bytes behind it.
 */
export async function persistAttachment(target: AttachmentTarget, attachment: IncomingAttachment) {
    const ownerId = 'emailMessageId' in target ? target.emailMessageId : target.emailEventId;
    const buffer = Buffer.from(attachment.contentBase64, 'base64');
    const key = `${ownerId}/${randomUUID()}-${attachment.filename}`;
    await storage.put(key, buffer);
    return prisma.emailAttachment.create({
        data: {
            ...('emailMessageId' in target ? { email_message_id: target.emailMessageId } : { email_event_id: target.emailEventId }),
            filename: attachment.filename,
            content_type: attachment.contentType,
            size: buffer.length,
            storage_key: key,
        },
    });
}

/** Deletes an attachment's stored bytes and its DB row. */
export async function deleteAttachment(attachmentId: string) {
    const attachment = await prisma.emailAttachment.findUnique({ where: { id: attachmentId } });
    if (!attachment) return;
    await storage.delete(attachment.storage_key);
    await prisma.emailAttachment.delete({ where: { id: attachmentId } });
}
