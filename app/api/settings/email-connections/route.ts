import { prisma } from '@/lib/db';
import { encryptSecret } from '@/lib/crypto';
import { testImapConnection } from '@/lib/imap-test';
import { getGraphToken } from '@/lib/graph-client';
import { getSessionUser } from '@/core/auth/session';

// Never include these in any API response.
const SELECT_SAFE_FIELDS = {
    id: true,
    email_address: true,
    display_name: true,
    status: true,
    purpose: true,
    auth_type: true,
    last_error: true,
    last_synced_at: true,
    imap_host: true,
    imap_port: true,
    created_at: true,
} as const;

const VALID_PURPOSES = new Set(['RECOVERY', 'SUPPORT', 'SALES', 'INFO', 'GENERAL']);

/** Free-text purposes are allowed (the user can label a custom mailbox), but normalize the known ones. */
function normalizePurpose(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.toUpperCase() === 'GENERAL') return null;
    return VALID_PURPOSES.has(trimmed.toUpperCase()) ? trimmed.toUpperCase() : trimmed;
}

/**
 * GET /api/settings/email-connections
 *
 * Real, database-backed connections — no demo data. Two kinds can exist:
 * IMAP_SMTP (plain login credentials) and MS_GRAPH_APP (a Microsoft 365
 * shared mailbox, reached via the tenant's Microsoft App Registration).
 */
export async function GET() {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser || !sessionUser.tenant_id) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const tenantId = sessionUser.tenant_id;
        const connections = await prisma.emailConnection.findMany({
            where: { tenant_id: tenantId },
            select: SELECT_SAFE_FIELDS,
            orderBy: { created_at: 'desc' },
        });

        return Response.json({ data: connections });
    } catch (error) {
        console.error('List email connections error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}

/**
 * POST /api/settings/email-connections
 *
 * Two request shapes, discriminated by `auth_type`:
 *  - IMAP_SMTP (default, omitting auth_type means this): tests the
 *    connection first, refuses to save credentials that don't work.
 *  - MS_GRAPH_APP: no per-mailbox credentials to test — instead confirms
 *    the tenant has a Microsoft App Registration at all (acquiring a real
 *    Graph token proves it), then saves just the mailbox address.
 * Passwords/secrets are encrypted before they ever touch the database.
 */
export async function POST(request: Request) {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser || !sessionUser.tenant_id) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const tenantId = sessionUser.tenant_id;

        const body = await request.json();
        const { auth_type, email_address, display_name, purpose } = body;

        if (!email_address) {
            return Response.json({ error: 'email_address is required' }, { status: 400 });
        }

        const normalizedPurpose = normalizePurpose(purpose);

        if (auth_type === 'MS_GRAPH_APP') {
            try {
                await getGraphToken(tenantId);
            } catch (error) {
                const message = error instanceof Error ? error.message : 'Unable to acquire a Microsoft Graph token';
                return Response.json(
                    { error: `No working Microsoft App Registration for this tenant: ${message}` },
                    { status: 422 }
                );
            }

            const connection = await prisma.$transaction(async (tx) => {
                if (normalizedPurpose) {
                    await tx.emailConnection.updateMany({
                        where: { tenant_id: tenantId, purpose: normalizedPurpose },
                        data: { purpose: null },
                    });
                }
                return tx.emailConnection.create({
                    data: {
                        tenant_id: tenantId,
                        email_address,
                        display_name: display_name || null,
                        purpose: normalizedPurpose,
                        auth_type: 'MS_GRAPH_APP',
                        status: 'CONNECTED',
                        last_synced_at: new Date(),
                    },
                    select: SELECT_SAFE_FIELDS,
                });
            });

            return Response.json({ data: connection }, { status: 201 });
        }

        const {
            imap_host,
            imap_port,
            imap_encryption,
            imap_username,
            imap_password,
            smtp_host,
            smtp_port,
            smtp_encryption,
            smtp_username,
            smtp_password,
        } = body;

        if (!imap_host || !imap_port || !imap_username || !imap_password) {
            return Response.json(
                { error: 'email_address and IMAP host/port/username/password are required' },
                { status: 400 }
            );
        }

        const testResult = await testImapConnection({
            host: imap_host,
            port: Number(imap_port),
            username: imap_username,
            password: imap_password,
        });

        if (!testResult.success) {
            return Response.json(
                { error: `Connection test failed: ${testResult.error}` },
                { status: 422 }
            );
        }

        const connection = await prisma.$transaction(async (tx) => {
            // At most one connection holds a given purpose at a time —
            // claiming it here hands it over rather than creating ambiguity
            // about which mailbox sendViaConnectedMailbox would pick.
            if (normalizedPurpose) {
                await tx.emailConnection.updateMany({
                    where: { tenant_id: tenantId, purpose: normalizedPurpose },
                    data: { purpose: null },
                });
            }
            return tx.emailConnection.create({
                data: {
                    tenant_id: tenantId,
                    email_address,
                    display_name: display_name || null,
                    purpose: normalizedPurpose,
                    auth_type: 'IMAP_SMTP',
                    status: 'CONNECTED',
                    last_synced_at: new Date(),
                    imap_host,
                    imap_port: Number(imap_port),
                    imap_encryption: imap_encryption || 'SSL/TLS',
                    imap_username,
                    imap_password_encrypted: encryptSecret(imap_password),
                    smtp_host: smtp_host || imap_host,
                    smtp_port: Number(smtp_port) || 465,
                    smtp_encryption: smtp_encryption || 'SSL/TLS',
                    smtp_username: smtp_username || imap_username,
                    smtp_password_encrypted: encryptSecret(smtp_password || imap_password),
                },
                select: SELECT_SAFE_FIELDS,
            });
        });

        return Response.json({ data: connection }, { status: 201 });
    } catch (error: unknown) {
        if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') {
            return Response.json(
                { error: 'A connection for this email address already exists' },
                { status: 409 }
            );
        }
        console.error('Create email connection error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
