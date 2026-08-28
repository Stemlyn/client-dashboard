import { prisma } from './db.ts';
import { getGraphToken } from './graph-client.ts';
import { stripHtml } from './html.ts';
// Type-only: erased at compile time, so it never triggers a runtime import
// of lib/ingest-email.ts (see the dynamic import note on pollGraphConnection
// below for why that matters here).
import type { IngestEmailParams } from './ingest-email.ts';

const GRAPH_BASE = 'https://graph.microsoft.com/v1.0';
const MESSAGE_SELECT = 'internetMessageId,conversationId,subject,from,body,receivedDateTime';

interface GraphMessage {
    internetMessageId: string;
    conversationId: string;
    subject: string | null;
    from: { emailAddress: { address: string | null; name: string | null } } | null;
    body: { contentType: string; content: string } | null;
    receivedDateTime: string;
}

/**
 * Pure — no network, no DB. Graph's conversationId is a native,
 * server-assigned thread identifier (unlike IMAP's References-header
 * derivation) — every message in a conversation carries the same value,
 * which is exactly the property lib/ingest-email.ts's open-ticket lookup
 * (external_thread_id) needs, so no fallback/self-reference logic is
 * required the way lib/imap-poll.ts needs for a References-less root
 * message.
 */
export function graphMessageToIngestParams(message: GraphMessage, mailboxAddress: string): IngestEmailParams {
    const isHtml = message.body?.contentType === 'html';
    return {
        external_message_id: message.internetMessageId,
        external_thread_id: message.conversationId,
        subject: message.subject,
        content: isHtml ? stripHtml(message.body?.content ?? '') : (message.body?.content ?? ''),
        content_html: isHtml ? (message.body?.content ?? null) : null,
        source: mailboxAddress,
        from_address: message.from?.emailAddress?.address ?? null,
        from_name: message.from?.emailAddress?.name ?? null,
    };
}

interface GraphConnectionForSync {
    id: string;
    tenant_id: string;
    email_address: string;
    graph_delta_link: string | null;
}

// Guards against two overlapping polls of the same connection — the 30s
// background poller (instrumentation.ts, via pollAllGraphConnections) and
// the manual "Sync Now" button can both call pollGraphConnection() for the
// same id with no other coordination. Mirrors lib/imap-poll.ts's identical
// guard; kept as its own file-local Set rather than sharing that one, since
// these are two separate polling worlds by connection id.
const connectionsCurrentlyPolling = new Set<string>();

/**
 * Syncs one Graph-based shared mailbox, ingesting every new message
 * through the exact same ingestInboundEmail() every other channel uses —
 * threading, dedup, and triage are all identical regardless of source.
 * Mirrors pollConnection's per-connection error isolation: a failure here
 * only marks this one connection ERROR, never throws out to the caller.
 */
export async function pollGraphConnection(connectionId: string): Promise<{ connectionId: string; fetched: number; error?: string }> {
    if (connectionsCurrentlyPolling.has(connectionId)) {
        return { connectionId, fetched: 0, error: 'Already syncing — skipped overlapping poll' };
    }
    connectionsCurrentlyPolling.add(connectionId);

    try {
        const connection = await prisma.emailConnection.findUnique({ where: { id: connectionId } });
        if (!connection || connection.status !== 'CONNECTED' || connection.auth_type !== 'MS_GRAPH_APP') {
            return { connectionId, fetched: 0 };
        }

        // Loaded dynamically (not as a top-level import) so that
        // lib/graph-mail-poll.test.ts — which exercises only the pure
        // graphMessageToIngestParams() above — never pulls in
        // ingest-email.ts's own `@/lib/...` alias imports, which Node's
        // native TS loader (no tsconfig-paths resolution) can't resolve
        // under plain `node --test`.
        const { ingestInboundEmail } = await import('./ingest-email.ts');
        const token = await getGraphToken(connection.tenant_id);
        const url = connection.graph_delta_link
            ?? `${GRAPH_BASE}/users/${encodeURIComponent(connection.email_address)}/mailFolders/inbox/messages/delta?$select=${MESSAGE_SELECT}`;

        let fetched = 0;
        let nextUrl: string | null = url;
        let deltaLink: string | null = null;

        while (nextUrl) {
            const response: Response = await fetch(nextUrl, { headers: { Authorization: `Bearer ${token}` } });
            if (response.status === 429) {
                const retryAfter = response.headers.get('Retry-After');
                throw new Error(`Graph API rate limited this request (429)${retryAfter ? `, retry after ${retryAfter}s` : ''} — will resume on the next poll cycle`);
            }
            if (!response.ok) {
                throw new Error(`Graph delta query failed: ${response.status} ${response.statusText}`);
            }
            const body = await response.json();

            for (const raw of body.value ?? []) {
                if ('@removed' in raw) continue; // a deleted message — nothing to ingest
                const params = graphMessageToIngestParams(raw as GraphMessage, connection.email_address);
                await ingestInboundEmail(connection.tenant_id, params);
                fetched += 1;
            }

            nextUrl = body['@odata.nextLink'] ?? null;
            if (body['@odata.deltaLink']) deltaLink = body['@odata.deltaLink'];
        }

        await prisma.emailConnection.update({
            where: { id: connectionId },
            data: {
                last_synced_at: new Date(),
                last_error: null,
                ...(deltaLink ? { graph_delta_link: deltaLink } : {}),
            },
        });

        return { connectionId, fetched };
    } catch (error) {
        const message = error instanceof Error ? error.message : 'Unknown Graph poll error';
        await prisma.emailConnection.update({ where: { id: connectionId }, data: { last_error: message } }).catch(() => {});
        return { connectionId, fetched: 0, error: message };
    } finally {
        connectionsCurrentlyPolling.delete(connectionId);
    }
}

export async function pollAllGraphConnections(tenantId?: string): Promise<Array<{ connectionId: string; fetched: number; error?: string }>> {
    const connections: GraphConnectionForSync[] = await prisma.emailConnection.findMany({
        where: { status: 'CONNECTED', auth_type: 'MS_GRAPH_APP', ...(tenantId ? { tenant_id: tenantId } : {}) },
        select: { id: true, tenant_id: true, email_address: true, graph_delta_link: true },
    });
    const results = [];
    for (const connection of connections) {
        results.push(await pollGraphConnection(connection.id));
    }
    return results;
}
