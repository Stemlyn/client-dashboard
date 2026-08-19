import { prisma } from '@/lib/db';

/**
 * GET /api/settings/email-connections/:id/folders
 *
 * Lists the IMAP folder mappings recorded for one connection. Empty until
 * the discover endpoint below has been called at least once.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const tenantId = process.env.NEXT_PUBLIC_MOCK_TENANT_ID;
        const { id } = await params;

        const connection = await prisma.emailConnection.findUnique({ where: { id } });
        if (!connection || connection.tenant_id !== tenantId) {
            return Response.json({ error: 'Connection not found' }, { status: 404 });
        }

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
