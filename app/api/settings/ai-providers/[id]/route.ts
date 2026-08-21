import { prisma } from '@/lib/db';
import { requireOwnedAiProviderConfig } from '@/lib/ai/config-access';
import { getSessionUser } from '@/core/auth/session';
import { requireRole, ForbiddenError } from '@/core/auth/rbac';

/**
 * DELETE /api/settings/ai-providers/:id
 *
 * Removes a configured provider. If it was the active one, is_active
 * simply goes away with the row — getActiveProvider then finds no active
 * row for the tenant and falls back to NoOpProvider, the same
 * graceful-degradation path as a misconfigured provider failing.
 */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const { id } = await params;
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
        const result = await requireOwnedAiProviderConfig(id, sessionUser.tenant_id);
        if ('error' in result) return result.error;

        await prisma.aiProviderConfig.delete({ where: { id } });
        return Response.json({ success: true });
    } catch (error) {
        console.error('Delete AI provider config error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
