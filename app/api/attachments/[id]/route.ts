import { prisma } from '@/lib/db';
import { storage } from '@/lib/storage';
import { getSessionUser } from '@/core/auth/session';

/**
 * GET /api/attachments/:id
 *
 * Streams a persisted attachment's real bytes back with its real
 * content type — this is what the conversation UI links to, not a
 * synthetic download.
 */
export async function GET(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { id } = await params;
        const sessionUser = await getSessionUser();
        if (!sessionUser || !sessionUser.tenant_id) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const tenantId = sessionUser.tenant_id;

        const attachment = await prisma.emailAttachment.findUnique({
            where: { id },
            include: { email_message: { include: { email_event: true } }, email_event: true },
        });

        // Belongs to exactly one of a reply message or the original inbound
        // email directly — see schema comment on EmailAttachment.
        const ownerTenantId = attachment?.email_message?.email_event.tenant_id ?? attachment?.email_event?.tenant_id;

        if (!attachment || ownerTenantId !== tenantId) {
            return Response.json({ error: 'Attachment not found' }, { status: 404 });
        }

        const bytes = await storage.get(attachment.storage_key);

        return new Response(new Uint8Array(bytes), {
            headers: {
                'Content-Type': attachment.content_type,
                'Content-Disposition': `attachment; filename="${attachment.filename.replace(/"/g, '')}"`,
                'Content-Length': String(attachment.size),
            },
        });
    } catch (error) {
        console.error('Get attachment error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
