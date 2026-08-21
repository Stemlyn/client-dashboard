import { pollConnection } from '@/lib/imap-poll';
import { requireOwnedConnection } from '@/lib/email-connections';
import { getSessionUser } from '@/core/auth/session';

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
        const sessionUser = await getSessionUser();
        if (!sessionUser || !sessionUser.tenant_id) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const ownership = await requireOwnedConnection(id, sessionUser.tenant_id);
        if ('error' in ownership) return ownership.error;
        const result = await pollConnection(id);
        return Response.json({ data: result });
    } catch (error) {
        console.error('Manual sync error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
