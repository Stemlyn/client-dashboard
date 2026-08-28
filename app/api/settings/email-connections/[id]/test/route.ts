import { prisma } from '@/lib/db';
import { decryptSecret } from '@/lib/crypto';
import { testImapConnection } from '@/lib/imap-test';
import { requireOwnedConnection } from '@/lib/email-connections';
import { getSessionUser } from '@/core/auth/session';

/**
 * POST /api/settings/email-connections/:id/test
 *
 * Re-tests an already-saved connection using its stored (decrypted)
 * credentials, and updates status/last_error/last_synced_at with the real
 * result — this is what the "Test Connection" button on the connections
 * list actually does now.
 */
export async function POST(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { id } = await params;
        const sessionUser = await getSessionUser();
        if (!sessionUser || !sessionUser.tenant_id) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const ownership = await requireOwnedConnection(id, sessionUser.tenant_id);
        if ('error' in ownership) return ownership.error;
        const { connection } = ownership;

        if (connection.auth_type !== 'IMAP_SMTP') {
            return Response.json({ error: 'This connection is not an IMAP/SMTP connection' }, { status: 400 });
        }

        const result = await testImapConnection({
            host: connection.imap_host!,
            port: connection.imap_port!,
            username: connection.imap_username!,
            password: decryptSecret(connection.imap_password_encrypted!),
        });

        const updated = await prisma.emailConnection.update({
            where: { id },
            data: {
                status: result.success ? 'CONNECTED' : 'ERROR',
                last_error: result.success ? null : (result.error ?? 'Unknown error'),
                last_synced_at: result.success ? new Date() : connection.last_synced_at,
            },
            select: {
                id: true,
                status: true,
                last_error: true,
                last_synced_at: true,
            },
        });

        return Response.json({ data: updated, success: result.success });
    } catch (error) {
        console.error('Re-test email connection error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
