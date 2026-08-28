import { prisma } from '@/lib/db';
import { encryptSecret } from '@/lib/crypto';
import { invalidateGraphClient } from '@/lib/graph-client';
import { getSessionUser } from '@/core/auth/session';
import { requireRole, ForbiddenError } from '@/core/auth/rbac';

// Never include client_secret_encrypted in any API response.
const SAFE_FIELDS = {
    id: true,
    azure_tenant_id: true,
    client_id: true,
    status: true,
    last_error: true,
    last_verified_at: true,
    created_at: true,
    updated_at: true,
} as const;

/**
 * GET /api/settings/microsoft-app-registration
 *
 * At most one row per tenant (enforced by the schema's tenant_id @unique).
 * Returns null data if nothing is configured yet, rather than a 404 — the
 * settings page treats "not configured" as a normal, expected state.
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

        const registration = await prisma.microsoftAppRegistration.findUnique({
            where: { tenant_id: sessionUser.tenant_id },
            select: SAFE_FIELDS,
        });
        return Response.json({ data: registration });
    } catch (error) {
        console.error('Get Microsoft App Registration error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}

/**
 * POST /api/settings/microsoft-app-registration
 *
 * Upsert — one row per tenant. Saving new credentials always resets
 * status to PENDING (the "Test Connection" button on the settings page
 * is what flips it to VERIFIED), so a bad edit can't keep showing a
 * stale VERIFIED badge.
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
        const { azure_tenant_id, client_id, client_secret } = body;

        if (!azure_tenant_id || !client_id) {
            return Response.json(
                { error: 'azure_tenant_id and client_id are required' },
                { status: 400 }
            );
        }

        const existing = await prisma.microsoftAppRegistration.findUnique({
            where: { tenant_id: tenantId },
            select: { id: true },
        });

        if (!existing && !client_secret) {
            return Response.json(
                { error: 'client_secret is required' },
                { status: 400 }
            );
        }

        const registration = await prisma.microsoftAppRegistration.upsert({
            where: { tenant_id: tenantId },
            update: {
                azure_tenant_id,
                client_id,
                status: 'PENDING',
                last_error: null,
                ...(client_secret ? { client_secret_encrypted: encryptSecret(client_secret) } : {}),
            },
            create: {
                tenant_id: tenantId,
                azure_tenant_id,
                client_id,
                client_secret_encrypted: encryptSecret(client_secret),
            },
            select: SAFE_FIELDS,
        });

        invalidateGraphClient(tenantId);

        return Response.json({ data: registration }, { status: 201 });
    } catch (error) {
        console.error('Save Microsoft App Registration error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
