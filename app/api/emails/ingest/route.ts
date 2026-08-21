import { ingestInboundEmail } from '@/lib/ingest-email';

/**
 * POST /api/emails/ingest
 *
 * HTTP entry point for any email channel (a webhook, a test script) to
 * create an email_event. The real IMAP poller (lib/imap-poll.ts) uses the
 * same underlying ingestInboundEmail() function directly rather than
 * calling this route over HTTP, so both paths share identical routing/SLA
 * behavior with no duplicated logic.
 */
export async function POST(request: Request) {
    try {
        // Deliberately NOT converted to getSessionUser() — confirmed via grep to
        // have zero callers anywhere in this codebase as of 2026-08-21 (real IMAP
        // ingestion goes through lib/imap-poll.ts directly). Likely a placeholder
        // for a future inbound-mail webhook provider; wire that up with its own
        // auth mechanism (e.g. a shared secret header) when it exists, don't
        // assume a user session.
        const tenantId = process.env.NEXT_PUBLIC_MOCK_TENANT_ID;
        if (!tenantId) {
            return Response.json({ error: 'Tenant ID not configured' }, { status: 500 });
        }

        const body = await request.json();
        const { external_message_id, external_thread_id } = body;

        if (!external_message_id || !external_thread_id) {
            return Response.json(
                { error: 'external_message_id and external_thread_id are required' },
                { status: 400 }
            );
        }

        const { event, deduplicated } = await ingestInboundEmail(tenantId, body);
        return Response.json({ data: event, deduplicated }, { status: deduplicated ? 200 : 201 });
    } catch (error) {
        console.error('Email ingest error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
