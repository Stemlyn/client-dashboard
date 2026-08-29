// app/api/settings/knowledge/[id]/source/route.ts
import { prisma } from '@/lib/db';
import { storage } from '@/lib/storage';
import { getSessionUser } from '@/core/auth/session';
import { requireRole, ForbiddenError } from '@/core/auth/rbac';

/**
 * DELETE /api/settings/knowledge/:id/source
 *
 * The "Remove source" action (design spec §4/§5): clears source_url,
 * or deletes the retained PDF file and clears pdf_storage_key/
 * pdf_filename. Content and status are never touched — an APPROVED
 * item stays APPROVED. This is separate from the full-item Delete.
 */
export async function DELETE(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser || !sessionUser.tenant_id) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        try {
            requireRole(sessionUser.role, ['SUPER_ADMIN']);
        } catch (error) {
            if (error instanceof ForbiddenError) {
                return Response.json({ error: error.message }, { status: 403 });
            }
            throw error;
        }
        const { id } = await params;

        const existing = await prisma.knowledgeItem.findUnique({ where: { id } });
        if (!existing || existing.tenant_id !== sessionUser.tenant_id) {
            return Response.json({ error: 'Knowledge item not found' }, { status: 404 });
        }

        if (existing.pdf_storage_key) {
            await storage.delete(existing.pdf_storage_key);
            const updated = await prisma.knowledgeItem.update({
                where: { id },
                data: { pdf_storage_key: null, pdf_filename: null },
            });
            return Response.json({ data: updated });
        }

        if (existing.source_url) {
            const updated = await prisma.knowledgeItem.update({
                where: { id },
                data: { source_url: null },
            });
            return Response.json({ data: updated });
        }

        return Response.json({ error: 'This item has no source to remove' }, { status: 400 });
    } catch (error) {
        console.error('Remove knowledge source error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
