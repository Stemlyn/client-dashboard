import { prisma } from '@/lib/db';
import { encryptSecret } from '@/lib/crypto';
import { getSessionUser } from '@/core/auth/session';
import { requireRole, ForbiddenError } from '@/core/auth/rbac';

const VALID_PROVIDERS = new Set(['mock', 'ollama', 'gemini', 'groq', 'none']);
const SELECT_SAFE_FIELDS = {
    id: true,
    provider_name: true,
    api_host: true,
    model_name: true,
    is_active: true,
    created_at: true,
    updated_at: true,
} as const;

/**
 * GET /api/settings/ai-providers
 *
 * Lists every AI provider this tenant has configured. Never returns the
 * encrypted API key — SELECT_SAFE_FIELDS omits it entirely, matching how
 * EmailConnection's password columns never leave the server.
 */
export async function GET() {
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
        const tenantId = sessionUser.tenant_id;
        const configs = await prisma.aiProviderConfig.findMany({
            where: { tenant_id: tenantId },
            select: SELECT_SAFE_FIELDS,
            orderBy: { created_at: 'asc' },
        });
        return Response.json({ data: configs });
    } catch (error) {
        console.error('List AI provider configs error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}

/**
 * POST /api/settings/ai-providers
 *
 * Creates or updates a provider's config — one row per (tenant, provider),
 * so re-saving the same provider's settings updates it in place instead
 * of creating a duplicate. Never activates on its own; a separate
 * /activate call is required, so saving new credentials for a provider
 * you're not using yet can't accidentally switch the live one.
 */
export async function POST(request: Request) {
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
        const tenantId = sessionUser.tenant_id;

        const body = await request.json();
        const { provider_name, api_key, api_host, model_name } = body;

        if (typeof provider_name !== 'string' || !VALID_PROVIDERS.has(provider_name)) {
            return Response.json(
                { error: `provider_name must be one of ${[...VALID_PROVIDERS].join(', ')}` },
                { status: 400 }
            );
        }

        const config = await prisma.aiProviderConfig.upsert({
            where: { tenant_id_provider_name: { tenant_id: tenantId, provider_name } },
            update: {
                api_host: api_host || null,
                model_name: model_name || null,
                ...(api_key ? { encrypted_api_key: encryptSecret(api_key) } : {}),
            },
            create: {
                tenant_id: tenantId,
                provider_name,
                api_host: api_host || null,
                model_name: model_name || null,
                encrypted_api_key: api_key ? encryptSecret(api_key) : null,
            },
            select: SELECT_SAFE_FIELDS,
        });

        return Response.json({ data: config }, { status: 201 });
    } catch (error) {
        console.error('Save AI provider config error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
