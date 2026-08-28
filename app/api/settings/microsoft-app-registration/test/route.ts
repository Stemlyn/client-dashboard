import { prisma } from '@/lib/db';
import { getGraphToken } from '@/lib/graph-client';
import { getSessionUser } from '@/core/auth/session';
import { requireRole, ForbiddenError } from '@/core/auth/rbac';

/**
 * POST /api/settings/microsoft-app-registration/test
 *
 * Acquires a real token and calls the lightest possible Graph endpoint
 * (GET /organization, which any valid app-only token can read) to
 * confirm the stored credentials actually work — mirrors the AI
 * Provider page's own healthCheck()-based "Test" button.
 */
export async function POST() {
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

        try {
            const token = await getGraphToken(tenantId);
            const response = await fetch('https://graph.microsoft.com/v1.0/organization', {
                headers: { Authorization: `Bearer ${token}` },
            });

            if (!response.ok) {
                const message = `Graph API rejected the request: ${response.status} ${response.statusText}`;
                await prisma.microsoftAppRegistration.update({
                    where: { tenant_id: tenantId },
                    data: { status: 'ERROR', last_error: message },
                });
                return Response.json({ data: { healthy: false, error: message } });
            }

            await prisma.microsoftAppRegistration.update({
                where: { tenant_id: tenantId },
                data: { status: 'VERIFIED', last_error: null, last_verified_at: new Date() },
            });
            return Response.json({ data: { healthy: true } });
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error acquiring Graph token';
            await prisma.microsoftAppRegistration.update({
                where: { tenant_id: tenantId },
                data: { status: 'ERROR', last_error: message },
            }).catch(() => {});
            return Response.json({ data: { healthy: false, error: message } });
        }
    } catch (error) {
        console.error('Test Microsoft App Registration error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
