import { prisma } from '@/lib/db';
import { encryptSecret, decryptSecret } from '@/lib/crypto';
import { testImapConnection } from '@/lib/imap-test';
import { requireOwnedConnection } from '@/lib/email-connections';
import { getSessionUser } from '@/core/auth/session';

const VALID_PURPOSES = new Set(['RECOVERY', 'SUPPORT', 'SALES', 'GENERAL']);

// Client-settable statuses only — CONNECTED/DISCONNECTED are the two ends of
// the manual toggle. ERROR and PENDING are system-derived (a failed test, an
// unverified new connection) and never settable directly from this endpoint.
const CLIENT_SETTABLE_STATUSES = new Set(['CONNECTED', 'DISCONNECTED']);

// Presence of any of these in the PATCH body means "this is an edit of the
// connection's own details", not just a purpose/status toggle.
const CONNECTION_DETAIL_FIELDS = new Set([
    'email_address', 'display_name',
    'imap_host', 'imap_port', 'imap_encryption', 'imap_username', 'imap_password',
    'smtp_host', 'smtp_port', 'smtp_encryption', 'smtp_username', 'smtp_password',
]);

// Safe to hand back to the client — includes enough of the connection
// detail to prefill an edit form, but never the encrypted password columns.
const EDIT_SAFE_FIELDS = {
    id: true,
    email_address: true,
    display_name: true,
    status: true,
    purpose: true,
    last_error: true,
    last_synced_at: true,
    imap_host: true,
    imap_port: true,
    imap_encryption: true,
    imap_username: true,
    smtp_host: true,
    smtp_port: true,
    smtp_encryption: true,
    smtp_username: true,
    created_at: true,
} as const;

function normalizePurpose(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.toUpperCase() === 'GENERAL') return null;
    return VALID_PURPOSES.has(trimmed.toUpperCase()) ? trimmed.toUpperCase() : trimmed;
}

/**
 * GET /api/settings/email-connections/:id
 *
 * Fetches one connection's editable detail — everything the edit form
 * needs to prefill except the two password columns, which never leave the
 * server once saved.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const { id } = await params;
        const sessionUser = await getSessionUser();
        if (!sessionUser || !sessionUser.tenant_id) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const result = await requireOwnedConnection(id, sessionUser.tenant_id);
        if ('error' in result) return result.error;
        const { connection } = result;
        const safe = Object.fromEntries(
            Object.keys(EDIT_SAFE_FIELDS).map((key) => [key, connection[key as keyof typeof connection]])
        );
        return Response.json({ data: safe });
    } catch (error) {
        console.error('Get email connection error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}

/**
 * PATCH /api/settings/email-connections/:id
 *
 * Three independent kinds of update, any of which can be combined in one
 * call:
 *  - `purpose`: which task (recovery/support/sales/…) this mailbox sends
 *    as. Reassigning takes the purpose away from whichever connection held
 *    it before, same as POST.
 *  - `status`: CONNECTED <-> DISCONNECTED — a soft pause, not a delete. A
 *    DISCONNECTED connection is skipped by IMAP polling and outbound send
 *    (both already filter on `status: 'CONNECTED'`) but its encrypted
 *    credentials stay in place so it can be reconnected without
 *    re-entering them. Actually removing the row is DELETE below.
 *  - Connection detail fields (email_address, display_name, imap_*,
 *    smtp_*): editing the mailbox's own settings. Password fields are
 *    optional — omit or send empty to keep the currently stored one.
 *    Whenever host/port/username/password actually change, the new
 *    combination is re-verified against the real mailbox before saving,
 *    same guarantee POST gives on creation — an edit that would silently
 *    break the mailbox is refused, not saved and discovered later.
 */
export async function PATCH(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { id } = await params;
        const body = await request.json();

        const sessionUser = await getSessionUser();
        if (!sessionUser || !sessionUser.tenant_id) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const result = await requireOwnedConnection(id, sessionUser.tenant_id);
        if ('error' in result) return result.error;
        const { connection: existing } = result;
        const tenantId = existing.tenant_id;

        const data: Record<string, unknown> = {};

        if ('purpose' in body) {
            data.purpose = normalizePurpose(body.purpose);
        }
        if ('status' in body) {
            if (typeof body.status !== 'string' || !CLIENT_SETTABLE_STATUSES.has(body.status)) {
                return Response.json({ error: 'status must be CONNECTED or DISCONNECTED' }, { status: 400 });
            }
            data.status = body.status;
        }

        const editingDetails = Object.keys(body).some((key) => CONNECTION_DETAIL_FIELDS.has(key));
        if (editingDetails) {
            if (existing.auth_type !== 'IMAP_SMTP') {
                return Response.json({ error: 'IMAP/SMTP detail fields cannot be edited on a Microsoft Graph connection' }, { status: 400 });
            }
            if ('email_address' in body) {
                if (!body.email_address) {
                    return Response.json({ error: 'email_address cannot be empty' }, { status: 400 });
                }
                data.email_address = body.email_address;
            }
            if ('display_name' in body) data.display_name = body.display_name || null;

            const nextImapHost = 'imap_host' in body ? body.imap_host : existing.imap_host;
            const nextImapPort = 'imap_port' in body ? Number(body.imap_port) : existing.imap_port;
            const nextImapUsername = 'imap_username' in body ? body.imap_username : existing.imap_username;
            const nextImapPassword: string = body.imap_password
                ? body.imap_password
                : decryptSecret(existing.imap_password_encrypted!);

            if (!nextImapHost || !nextImapPort || !nextImapUsername || !nextImapPassword) {
                return Response.json({ error: 'IMAP host/port/username/password are required' }, { status: 400 });
            }

            // Re-verify whenever anything that affects the actual login
            // changed — silently saving a broken edit is worse than
            // refusing it up front.
            const imapChanged =
                nextImapHost !== existing.imap_host ||
                nextImapPort !== existing.imap_port ||
                nextImapUsername !== existing.imap_username ||
                Boolean(body.imap_password);

            if (imapChanged) {
                const testResult = await testImapConnection({
                    host: nextImapHost,
                    port: nextImapPort,
                    username: nextImapUsername,
                    password: nextImapPassword,
                });
                if (!testResult.success) {
                    return Response.json(
                        { error: `Connection test failed: ${testResult.error}` },
                        { status: 422 }
                    );
                }
            }

            data.imap_host = nextImapHost;
            data.imap_port = nextImapPort;
            if ('imap_encryption' in body) data.imap_encryption = body.imap_encryption || 'SSL/TLS';
            data.imap_username = nextImapUsername;
            if (body.imap_password) data.imap_password_encrypted = encryptSecret(body.imap_password);

            if ('smtp_host' in body) data.smtp_host = body.smtp_host || nextImapHost;
            if ('smtp_port' in body) data.smtp_port = Number(body.smtp_port) || 465;
            if ('smtp_encryption' in body) data.smtp_encryption = body.smtp_encryption || 'SSL/TLS';
            if ('smtp_username' in body) data.smtp_username = body.smtp_username || nextImapUsername;
            if (body.smtp_password) data.smtp_password_encrypted = encryptSecret(body.smtp_password);

            // A successful re-test after an edit means the mailbox is good
            // again — clear a stale error and restore CONNECTED, unless the
            // caller is simultaneously setting a different status itself.
            if (imapChanged && !('status' in body)) {
                data.status = 'CONNECTED';
                data.last_error = null;
                data.last_synced_at = new Date();
            }
        }

        if (Object.keys(data).length === 0) {
            return Response.json({ error: 'Nothing to update' }, { status: 400 });
        }

        const connection = await prisma.$transaction(async (tx) => {
            if (data.purpose) {
                await tx.emailConnection.updateMany({
                    where: { tenant_id: tenantId, purpose: data.purpose as string, id: { not: id } },
                    data: { purpose: null },
                });
            }
            return tx.emailConnection.update({
                where: { id },
                data,
                select: EDIT_SAFE_FIELDS,
            });
        });

        return Response.json({ data: connection });
    } catch (error: unknown) {
        if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') {
            return Response.json(
                { error: 'A connection for this email address already exists' },
                { status: 409 }
            );
        }
        console.error('Update email connection error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}

/**
 * DELETE /api/settings/email-connections/:id
 *
 * Permanently removes the connection (and its encrypted credentials) from
 * the database. This is "Remove" — the destructive action — distinct from
 * the soft "Disconnect" (PATCH status=DISCONNECTED) above.
 */
export async function DELETE(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { id } = await params;
        const sessionUser = await getSessionUser();
        if (!sessionUser || !sessionUser.tenant_id) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const result = await requireOwnedConnection(id, sessionUser.tenant_id);
        if ('error' in result) return result.error;
        await prisma.emailConnection.delete({ where: { id } });
        return Response.json({ success: true });
    } catch (error) {
        console.error('Delete email connection error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
