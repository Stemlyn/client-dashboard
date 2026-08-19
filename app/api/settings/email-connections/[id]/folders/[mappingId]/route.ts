import { prisma } from '@/lib/db';

/**
 * PATCH /api/settings/email-connections/:id/folders/:mappingId
 *
 * Toggles whether a discovered IMAP folder is actively synced. Ownership is
 * checked two levels deep — the connection belongs to this tenant, and the
 * mapping belongs to this connection — before the row is touched.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string; mappingId: string }> }) {
    try {
        const tenantId = process.env.NEXT_PUBLIC_MOCK_TENANT_ID;
        const { id, mappingId } = await params;

        const connection = await prisma.emailConnection.findUnique({ where: { id } });
        if (!connection || connection.tenant_id !== tenantId) {
            return Response.json({ error: 'Connection not found' }, { status: 404 });
        }

        const mapping = await prisma.mailboxFolderMapping.findUnique({ where: { id: mappingId } });
        if (!mapping || mapping.email_connection_id !== id) {
            return Response.json({ error: 'Folder mapping not found' }, { status: 404 });
        }

        const body = await request.json();
        if (typeof body.enabled !== 'boolean') {
            return Response.json({ error: 'enabled must be a boolean' }, { status: 400 });
        }

        const updated = await prisma.mailboxFolderMapping.update({
            where: { id: mappingId },
            data: { enabled: body.enabled },
        });
        return Response.json({ data: updated });
    } catch (error) {
        console.error('Update mailbox folder mapping error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
