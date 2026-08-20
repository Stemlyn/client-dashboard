import { prisma } from '@/lib/db';
import type { AiProviderConfig } from '@prisma/client';

export type OwnedConfigResult =
    | { config: AiProviderConfig }
    | { error: Response };

/**
 * Fetches an AiProviderConfig by id and verifies it belongs to the
 * calling tenant, returning a ready-to-return 404 if not — same pattern
 * as lib/email-connections.ts's requireOwnedConnection, applied from the
 * start instead of copy-pasted five times and fixed later.
 */
export async function requireOwnedAiProviderConfig(id: string): Promise<OwnedConfigResult> {
    const tenantId = process.env.NEXT_PUBLIC_MOCK_TENANT_ID;
    const config = await prisma.aiProviderConfig.findUnique({ where: { id } });
    if (!config || config.tenant_id !== tenantId) {
        return { error: Response.json({ error: 'AI provider config not found' }, { status: 404 }) };
    }
    return { config };
}
