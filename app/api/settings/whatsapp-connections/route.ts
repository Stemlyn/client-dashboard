import { prisma } from '@/lib/db';
import { encryptSecret } from '@/lib/crypto';
import { testWhatsAppConnection } from '@/lib/whatsapp-test';
import { getSessionUser } from '@/core/auth/session';

// Never include access_token_encrypted in any API response.
const SELECT_SAFE_FIELDS = {
    id: true,
    display_name: true,
    status: true,
    purpose: true,
    last_error: true,
    last_synced_at: true,
    phone_number_id: true,
    display_phone_number: true,
    waba_id: true,
    created_at: true,
} as const;

const VALID_PURPOSES = new Set(['RECOVERY', 'SUPPORT', 'SALES', 'GENERAL']);

function normalizePurpose(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.toUpperCase() === 'GENERAL') return null;
    return VALID_PURPOSES.has(trimmed.toUpperCase()) ? trimmed.toUpperCase() : trimmed;
}

/**
 * GET /api/settings/whatsapp-connections
 *
 * Real, database-backed WhatsApp Business numbers — no demo data.
 */
export async function GET() {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser || !sessionUser.tenant_id) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const tenantId = sessionUser.tenant_id;
        const connections = await prisma.whatsAppConnection.findMany({
            where: { tenant_id: tenantId },
            select: SELECT_SAFE_FIELDS,
            orderBy: { created_at: 'desc' },
        });

        return Response.json({ data: connections });
    } catch (error) {
        console.error('List WhatsApp connections error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}

/**
 * POST /api/settings/whatsapp-connections
 *
 * Tests the number + token against Meta's Graph API first — refuses to
 * save credentials that don't actually work, same gate email connections
 * use. The access token is encrypted before it ever touches the database.
 */
export async function POST(request: Request) {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser || !sessionUser.tenant_id) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const tenantId = sessionUser.tenant_id;

        const body = await request.json();
        const { display_name, purpose, phone_number_id, waba_id, access_token } = body;

        if (!phone_number_id || !access_token) {
            return Response.json({ error: 'phone_number_id and access_token are required' }, { status: 400 });
        }

        const testResult = await testWhatsAppConnection({ phoneNumberId: phone_number_id, accessToken: access_token });
        if (!testResult.success) {
            return Response.json({ error: `Connection test failed: ${testResult.error}` }, { status: 422 });
        }

        const normalizedPurpose = normalizePurpose(purpose);

        const connection = await prisma.$transaction(async (tx) => {
            // At most one connection holds a given purpose at a time — same
            // rule as email, so sendViaWhatsApp's purpose lookup is never
            // ambiguous about which number to send from.
            if (normalizedPurpose) {
                await tx.whatsAppConnection.updateMany({
                    where: { tenant_id: tenantId, purpose: normalizedPurpose },
                    data: { purpose: null },
                });
            }
            return tx.whatsAppConnection.create({
                data: {
                    tenant_id: tenantId,
                    display_name: display_name || testResult.verifiedName || null,
                    purpose: normalizedPurpose,
                    status: 'CONNECTED',
                    last_synced_at: new Date(),
                    phone_number_id,
                    display_phone_number: testResult.displayPhoneNumber ?? phone_number_id,
                    waba_id: waba_id || null,
                    access_token_encrypted: encryptSecret(access_token),
                },
                select: SELECT_SAFE_FIELDS,
            });
        });

        return Response.json({ data: connection }, { status: 201 });
    } catch (error: unknown) {
        if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') {
            return Response.json({ error: 'A connection for this phone number already exists' }, { status: 409 });
        }
        console.error('Create WhatsApp connection error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
