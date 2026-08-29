import { prisma } from '@/lib/db';
import { getSessionUser } from '@/core/auth/session';
import { requireRole, ForbiddenError } from '@/core/auth/rbac';

const VALID_STATUSES = new Set(['DRAFT', 'APPROVED', 'ARCHIVED']);

/** PATCH /api/settings/knowledge/:id — edit content, or change status (the approve/archive workflow). */
export async function PATCH(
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

        const body = await request.json();
        const { title, content, category, source, source_url, status } = body;

        if (status !== undefined && !VALID_STATUSES.has(status)) {
            return Response.json({ error: 'status must be DRAFT, APPROVED, or ARCHIVED' }, { status: 400 });
        }

        const updated = await prisma.knowledgeItem.update({
            where: { id },
            data: {
                ...(title !== undefined ? { title } : {}),
                ...(content !== undefined ? { content } : {}),
                ...(category !== undefined ? { category } : {}),
                ...(source !== undefined ? { source } : {}),
                ...(source_url !== undefined ? { source_url } : {}),
                ...(status !== undefined ? {
                    status,
                    version: { increment: 1 },
                    last_reviewed_at: new Date(),
                    approved_by: status === 'APPROVED' ? sessionUser.id : existing.approved_by,
                } : {}),
            },
        });

        return Response.json({ data: updated });
    } catch (error) {
        console.error('Update knowledge item error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}

/** DELETE /api/settings/knowledge/:id */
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

        await prisma.knowledgeItem.delete({ where: { id } });
        return Response.json({ data: { success: true } });
    } catch (error) {
        console.error('Delete knowledge item error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
