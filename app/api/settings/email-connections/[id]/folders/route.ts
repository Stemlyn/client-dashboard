import { prisma } from '@/lib/db';
import { requireOwnedConnection } from '@/lib/email-connections';
import { getSessionUser } from '@/core/auth/session';

/**
 * GET /api/settings/email-connections/:id/folders
 *
 * Lists the IMAP folder mappings recorded for one connection. Empty until
 * the discover endpoint below has been called at least once.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const { id } = await params;

        const sessionUser = await getSessionUser();
        if (!sessionUser || !sessionUser.tenant_id) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const ownership = await requireOwnedConnection(id, sessionUser.tenant_id);
        if ('error' in ownership) return ownership.error;

        const mappings = await prisma.mailboxFolderMapping.findMany({
            where: { email_connection_id: id },
            orderBy: { folder_path: 'asc' },
        });
        return Response.json({ data: mappings });
    } catch (error) {
        console.error('List mailbox folders error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
