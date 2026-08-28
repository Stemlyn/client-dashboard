import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { prisma } from '@/lib/db';
import { decryptSecret } from '@/lib/crypto';
import { ingestInboundEmail } from '@/lib/ingest-email';
import { stripHtml } from '@/lib/html';
import type { IncomingAttachment } from '@/lib/attachment-persist';
import { resolveFolderSyncTargets, type FolderSyncTarget } from '@/lib/imap-folder-sync';

export interface PollResult {
    connectionId: string;
    fetched: number;
    error?: string;
}

// First-ever sync doesn't backfill the whole mailbox history — just enough
// recent mail that the Inbox isn't empty. Every poll after that is a real
// incremental sync from the last UID actually seen.
const INITIAL_BACKFILL = 10;

// Guards against two overlapping polls of the same connection — the 30s
// background poller (instrumentation.ts) and the manual "Sync Now" button
// can both call pollConnection() for the same id with no other
// coordination. A second concurrent IMAP session per mailbox wastes a
// fetch and briefly holds two mailbox locks for no benefit; ingestion
// itself stays safe either way (ingestInboundEmail dedupes), but there's
// no reason to allow the race when it costs nothing to close.
const connectionsCurrentlyPolling = new Set<string>();

interface ConnectionForSync {
    id: string;
    tenant_id: string;
    email_address: string;
}

/**
 * Syncs one IMAP folder against one cursor, ingesting every new message
 * through the same routing/SLA path as every other source. Returns the
 * highest UID seen (or the prior cursor unchanged if nothing new arrived)
 * so the caller can persist it wherever this target's cursor lives — this
 * function never writes to the database itself, only reads/fetches IMAP.
 */
async function syncFolder(
    client: ImapFlow,
    connection: ConnectionForSync,
    target: FolderSyncTarget
): Promise<{ fetched: number; highestUid: number }> {
    let fetched = 0;
    const lock = await client.getMailboxLock(target.folderPath);
    try {
        const mailboxStatus = client.mailbox;
        const uidNext = mailboxStatus && typeof mailboxStatus === 'object' ? mailboxStatus.uidNext : undefined;
        const startUid = target.sinceUid
            ? target.sinceUid + 1
            : Math.max(1, (uidNext ?? 1) - INITIAL_BACKFILL);

        let highestUid = target.sinceUid ?? 0;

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

        return { fetched, highestUid };
    } finally {
        lock.release();
    }
}

/**
 * Polls one connected mailbox for messages newer than the last synced UID
 * in each of its enabled folders (or just INBOX, if no MailboxFolderMapping
 * rows exist for it yet — see lib/imap-folder-sync.ts). UID-based (not date
 * or \Seen flag) because it's the only IMAP-native way to know "have I
 * already processed this message" that survives the user reading mail in a
 * real client too.
 */
export async function pollConnection(connectionId: string): Promise<PollResult> {
    if (connectionsCurrentlyPolling.has(connectionId)) {
        return { connectionId, fetched: 0, error: 'Already syncing — skipped overlapping poll' };
    }
    connectionsCurrentlyPolling.add(connectionId);

    try {
        const connection = await prisma.emailConnection.findUnique({
            where: { id: connectionId },
            include: { folder_mappings: true },
        });
        if (!connection || connection.status !== 'CONNECTED') {
            return { connectionId, fetched: 0 };
        }

        const client = new ImapFlow({
            host: connection.imap_host!,
            port: connection.imap_port!,
            secure: connection.imap_encryption !== 'NONE',
            auth: {
                user: connection.imap_username!,
                pass: decryptSecret(connection.imap_password_encrypted!),
            },
            logger: false,
        });

        const targets = resolveFolderSyncTargets(connection, connection.folder_mappings);
        let totalFetched = 0;
        // One entry per failed folder, so a mailbox with several enabled
        // folders doesn't lose earlier failures when a later one overwrites
        // a single shared variable — every broken folder shows up in
        // last_error, not just the most recent.
        const folderErrors: string[] = [];

        try {
            await client.connect();

            for (const target of targets) {
                try {
                    const { fetched, highestUid } = await syncFolder(client, connection, target);
                    totalFetched += fetched;

                    if (target.cursorTarget.type === 'connection') {
                        await prisma.emailConnection.update({
                            where: { id: connection.id },
                            data: { last_synced_uid: highestUid },
                        });
                    } else {
                        await prisma.mailboxFolderMapping.update({
                            where: { id: target.cursorTarget.mappingId },
                            data: { last_synced_uid: highestUid },
                        });
                    }
                } catch (folderError) {
                    // One folder's failure (deleted folder, permission change)
                    // doesn't abort the rest — same isolation principle as
                    // pollAllConnections not letting one connection's failure
                    // stop the others below.
                    const message = folderError instanceof Error ? folderError.message : 'Unknown error';
                    folderErrors.push(`${target.folderPath}: ${message}`);
                }
            }

            const lastError = folderErrors.length > 0 ? folderErrors.join('; ') : null;

            // Mirrors the old code's ordering: the "poll succeeded" status update
            // happens before logout, not after, so a logout failure can't erase a
            // real success. And last_synced_at only advances when every target
            // synced cleanly — a partial or total failure leaves it untouched,
            // matching the old code's failure semantics (a failed poll never
            // bumped last_synced_at).
            if (lastError === null) {
                await prisma.emailConnection.update({
                    where: { id: connection.id },
                    data: { last_synced_at: new Date(), last_error: null },
                });
            } else {
                await prisma.emailConnection.update({
                    where: { id: connection.id },
                    data: { last_error: lastError },
                });
            }

            await client.logout();
            return { connectionId, fetched: totalFetched, error: lastError ?? undefined };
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
            return { connectionId, fetched: totalFetched, error: message };
        }
    } finally {
        connectionsCurrentlyPolling.delete(connectionId);
    }
}

export async function pollAllConnections(tenantId?: string): Promise<PollResult[]> {
    const connections = await prisma.emailConnection.findMany({
        // auth_type filter added because MS_GRAPH_APP connections (see
        // lib/graph-mail-poll.ts) are polled by an entirely separate code
        // path — without this filter, a Graph connection would reach
        // pollConnection() below and crash on the now-nullable IMAP
        // fields it never populates.
        where: { status: 'CONNECTED', auth_type: 'IMAP_SMTP', ...(tenantId ? { tenant_id: tenantId } : {}) },
    });
    const results: PollResult[] = [];
    for (const connection of connections) {
        results.push(await pollConnection(connection.id));
    }
    return results;
}
