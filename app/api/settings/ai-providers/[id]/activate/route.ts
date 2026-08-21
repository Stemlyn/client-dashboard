import { prisma } from '@/lib/db';
import { requireOwnedAiProviderConfig } from '@/lib/ai/config-access';
import { getSessionUser } from '@/core/auth/session';
import { requireRole, ForbiddenError } from '@/core/auth/rbac';

/**
 * POST /api/settings/ai-providers/:id/activate
 *
 * Makes this the tenant's active provider — radio-button semantics, not
 * a toggle: deactivates every other config row for the tenant in the
 * same transaction, so exactly one (or zero) rows have is_active true at
 * a time. Mirrors EmailConnection.purpose's reassignment pattern.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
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
        const { config } = result;

        const updated = await prisma.$transaction(async (tx) => {
            await tx.aiProviderConfig.updateMany({
                where: { tenant_id: config.tenant_id, id: { not: id } },
                data: { is_active: false },
            });
            return tx.aiProviderConfig.update({
                where: { id },
                data: { is_active: true },
                select: {
                    id: true, provider_name: true, api_host: true, model_name: true,
                    is_active: true, created_at: true, updated_at: true,
                },
            });
        });

        return Response.json({ data: updated });
    } catch (error) {
        console.error('Activate AI provider config error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
