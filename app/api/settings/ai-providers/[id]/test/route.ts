import { requireOwnedAiProviderConfig } from '@/lib/ai/config-access';
import { buildProvider } from '@/lib/ai/manager';
import { getSessionUser } from '@/core/auth/session';
import { requireRole, ForbiddenError } from '@/core/auth/rbac';

/**
 * POST /api/settings/ai-providers/:id/test
 *
 * Builds the real provider instance from this row's config (mirroring
 * exactly what getActiveProvider would construct if this row were
 * active) and calls its healthCheck() — lets a user verify
 * credentials/host before activating, the same "Test Connection"
 * pattern EmailConnection already uses.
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

        const provider = buildProvider(config);
        const healthy = await provider.healthCheck();

        return Response.json({ data: { healthy, provider_name: provider.name } });
    } catch (error) {
        console.error('Test AI provider config error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
