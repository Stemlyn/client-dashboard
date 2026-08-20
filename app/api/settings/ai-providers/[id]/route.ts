import { prisma } from '@/lib/db';
import { requireOwnedAiProviderConfig } from '@/lib/ai/config-access';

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
        const result = await requireOwnedAiProviderConfig(id);
        if ('error' in result) return result.error;

        await prisma.aiProviderConfig.delete({ where: { id } });
        return Response.json({ success: true });
    } catch (error) {
        console.error('Delete AI provider config error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
