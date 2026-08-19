import { prisma } from '@/lib/db';
import type { EmailConnection } from '@prisma/client';

export type OwnedConnectionResult =
    | { connection: EmailConnection }
    | { error: Response };

/**
 * Fetches a connection by id and verifies it belongs to the calling
 * tenant, returning a ready-to-return 404 if not. Every route under
 * email-connections/[id]/** must call this before reading or mutating a
 * connection — this used to be five copies of the same inline check, and
 * three routes (test, sync, DELETE) had skipped it entirely.
 */
export async function requireOwnedConnection(id: string): Promise<OwnedConnectionResult> {
    const tenantId = process.env.NEXT_PUBLIC_MOCK_TENANT_ID;
    const connection = await prisma.emailConnection.findUnique({ where: { id } });
    if (!connection || connection.tenant_id !== tenantId) {
        return { error: Response.json({ error: 'Connection not found' }, { status: 404 }) };
    }
    return { connection };
}
