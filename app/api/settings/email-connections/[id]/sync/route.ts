import { pollConnection } from '@/lib/imap-poll';
import { requireOwnedConnection } from '@/lib/email-connections';

/**
 * POST /api/settings/email-connections/:id/sync
 *
 * Triggers an immediate IMAP poll for one connection instead of waiting for
 * the background interval — mainly for verifying a connection actually
 * receives mail without a 30s wait.
 */
export async function POST(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { id } = await params;
        const ownership = await requireOwnedConnection(id);
        if ('error' in ownership) return ownership.error;
        const result = await pollConnection(id);
        return Response.json({ data: result });
    } catch (error) {
        console.error('Manual sync error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
