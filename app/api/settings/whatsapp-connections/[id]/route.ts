import { prisma } from '@/lib/db';
import { getSessionUser } from '@/core/auth/session';

const VALID_PURPOSES = new Set(['RECOVERY', 'SUPPORT', 'SALES', 'GENERAL']);

function normalizePurpose(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.toUpperCase() === 'GENERAL') return null;
    return VALID_PURPOSES.has(trimmed.toUpperCase()) ? trimmed.toUpperCase() : trimmed;
}

/**
 * PATCH /api/settings/whatsapp-connections/:id
 *
 * Currently only reassigns which task this number sends as — the only
 * mutable field a connected number has, same as email connections.
 */
export async function PATCH(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser || !sessionUser.tenant_id) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const tenantId = sessionUser.tenant_id;
        const { id } = await params;
        const body = await request.json();
        const normalizedPurpose = normalizePurpose(body.purpose);

        const existing = await prisma.whatsAppConnection.findUnique({ where: { id } });
        if (!existing || existing.tenant_id !== tenantId) {
            return Response.json({ error: 'Connection not found' }, { status: 404 });
        }

        const connection = await prisma.$transaction(async (tx) => {
            if (normalizedPurpose) {
                await tx.whatsAppConnection.updateMany({
                    where: { tenant_id: tenantId, purpose: normalizedPurpose, id: { not: id } },
                    data: { purpose: null },
                });
            }
            return tx.whatsAppConnection.update({
                where: { id },
                data: { purpose: normalizedPurpose },
                select: {
                    id: true,
                    display_name: true,
                    status: true,
                    purpose: true,
                    last_error: true,
                    last_synced_at: true,
                    phone_number_id: true,
                    display_phone_number: true,
                    created_at: true,
                },
            });
        });

        return Response.json({ data: connection });
    } catch (error) {
        console.error('Update WhatsApp connection error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}

/**
 * DELETE /api/settings/whatsapp-connections/:id
 *
 * Actually removes the connection (and its encrypted access token) from
 * the database — the real "Disconnect" action.
 */
export async function DELETE(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { id } = await params;
        await prisma.whatsAppConnection.delete({ where: { id } });
        return Response.json({ success: true });
    } catch (error) {
        console.error('Delete WhatsApp connection error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
