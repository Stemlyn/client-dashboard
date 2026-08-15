import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { prisma } from '@/lib/db';
import { decryptSecret } from '@/lib/crypto';
import { ingestInboundEmail } from '@/lib/ingest-email';
import { stripHtml } from '@/lib/html';
import type { IncomingAttachment } from '@/lib/attachment-persist';

export interface PollResult {
    connectionId: string;
    fetched: number;
    error?: string;
}

// First-ever sync doesn't backfill the whole mailbox history — just enough
// recent mail that the Inbox isn't empty. Every poll after that is a real
// incremental sync from the last UID actually seen.
const INITIAL_BACKFILL = 10;

/**
 * Polls one connected mailbox for messages newer than the last synced UID,
 * parses each, and ingests it through the same routing/SLA path as every
 * other source. UID-based (not date or \Seen flag) because it's the only
 * IMAP-native way to know "have I already processed this message" that
 * survives the user reading mail in a real client too.
 */
export async function pollConnection(connectionId: string): Promise<PollResult> {
    const connection = await prisma.emailConnection.findUnique({ where: { id: connectionId } });
    if (!connection || connection.status !== 'CONNECTED') {
        return { connectionId, fetched: 0 };
    }

    const client = new ImapFlow({
        host: connection.imap_host,
        port: connection.imap_port,
        secure: connection.imap_encryption !== 'NONE',
        auth: {
            user: connection.imap_username,
            pass: decryptSecret(connection.imap_password_encrypted),
        },
        logger: false,
    });

    let fetched = 0;
    try {
        await client.connect();
        const lock = await client.getMailboxLock('INBOX');
        try {
            const mailboxStatus = client.mailbox;
            const uidNext = mailboxStatus && typeof mailboxStatus === 'object' ? mailboxStatus.uidNext : undefined;
            const startUid = connection.last_synced_uid
                ? connection.last_synced_uid + 1
                : Math.max(1, (uidNext ?? 1) - INITIAL_BACKFILL);

            let highestUid = connection.last_synced_uid ?? 0;

            for await (const msg of client.fetch(
                `${startUid}:*`,
                { uid: true, source: true },
                { uid: true }
            )) {
                if (!msg.source) continue;
                const parsed = await simpleParser(msg.source);

                const messageId = parsed.messageId || `imap-${connection.id}-${msg.uid}`;
                const references = Array.isArray(parsed.references) ? parsed.references[0] : parsed.references;
                const fromAddr = parsed.from?.value?.[0];

                // Prefer the real HTML part when the sender's client sent one —
                // the plain-text alternative often carries visible
                // "Label <mailto:...>" / "<tel:...>" URL annotations (common in
                // corporate signature blocks) that read as garbled raw markup
                // when shown as-is instead of as an actual link.
                const htmlBody = typeof parsed.html === 'string' ? parsed.html : null;
                const textBody = parsed.text ?? (htmlBody ? stripHtml(htmlBody) : null);

                // Only real attachments — inline images referenced by the
                // HTML body itself (cid:/related) are already part of
                // content_html and would otherwise show up twice.
                const attachments: IncomingAttachment[] = (parsed.attachments ?? [])
                    .filter((a) => a.contentDisposition !== 'inline')
                    .map((a) => ({
                        filename: a.filename || 'attachment',
                        contentType: a.contentType,
                        contentBase64: Buffer.from(a.content).toString('base64'),
                    }));

                await ingestInboundEmail(connection.tenant_id, {
                    external_message_id: messageId,
                    external_thread_id: references || messageId,
                    subject: parsed.subject ?? null,
                    content: textBody,
                    content_html: htmlBody,
                    source: connection.email_address,
                    from_address: fromAddr?.address ?? null,
                    from_name: fromAddr?.name ?? null,
                    attachments,
                });

                fetched += 1;
                if (msg.uid > highestUid) highestUid = msg.uid;
            }

            await prisma.emailConnection.update({
                where: { id: connection.id },
                data: { last_synced_uid: highestUid, last_synced_at: new Date(), last_error: null },
            });
        } finally {
            lock.release();
        }
        await client.logout();
        return { connectionId, fetched };
    } catch (error) {
        const message = error instanceof Error ? error.message : 'Unknown IMAP error';
        // Deliberately does NOT touch `status` — a transient receive-side
        // failure shouldn't disable sending, which gates on that same field.
        await prisma.emailConnection
            .update({ where: { id: connectionId }, data: { last_error: message } })
            .catch(() => {});
        try {
            client.close();
        } catch {
            // already closed/never opened — nothing to do
        }
        return { connectionId, fetched, error: message };
    }
}

export async function pollAllConnections(tenantId?: string): Promise<PollResult[]> {
    const connections = await prisma.emailConnection.findMany({
        where: { status: 'CONNECTED', ...(tenantId ? { tenant_id: tenantId } : {}) },
    });
    const results: PollResult[] = [];
    for (const connection of connections) {
        results.push(await pollConnection(connection.id));
    }
    return results;
}
