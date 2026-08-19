import { prisma } from '@/lib/db';
import { requireOwnedConnection } from '@/lib/email-connections';

/**
 * GET /api/settings/email-connections/:id/folders
 *
 * Lists the IMAP folder mappings recorded for one connection. Empty until
 * the discover endpoint below has been called at least once.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const { id } = await params;

        const ownership = await requireOwnedConnection(id);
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
