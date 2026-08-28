import { ImapFlow } from 'imapflow';
import { prisma } from '@/lib/db';
import { decryptSecret } from '@/lib/crypto';
import { requireOwnedConnection } from '@/lib/email-connections';
import { getSessionUser } from '@/core/auth/session';

/**
 * POST /api/settings/email-connections/:id/folders/discover
 *
 * Connects to the mailbox and lists its real IMAP folders, upserting a
 * MailboxFolderMapping row for each one. Existing rows are left untouched
 * (`update: {}`) so a re-discover never clobbers a user's enabled/disabled
 * choice or a folder's sync cursor — it only adds rows for folders that
 * weren't seen before. New folders default to disabled except INBOX, which
 * inherits the connection's own cursor so it doesn't need a fresh backfill.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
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
            return Response.json({ error: 'This connection is not an IMAP/SMTP connection — folder discovery is IMAP-only' }, { status: 400 });
        }

        const client = new ImapFlow({
            host: connection.imap_host!,
            port: connection.imap_port!,
            secure: connection.imap_encryption !== 'NONE',
            auth: {
                user: connection.imap_username!,
                pass: decryptSecret(connection.imap_password_encrypted!),
            },
            logger: false,
        });

        let folderPaths: string[];
        try {
            await client.connect();
            const list = await client.list();
            folderPaths = list.map((entry) => entry.path);
            await client.logout();
        } catch (imapError) {
            try {
                client.close();
            } catch {
                // already closed/never opened
            }
            const message = imapError instanceof Error ? imapError.message : 'Unknown IMAP error';
            return Response.json({ error: `Could not list folders: ${message}` }, { status: 502 });
        }

        for (const folderPath of folderPaths) {
            const isInbox = folderPath.toUpperCase() === 'INBOX';
            await prisma.mailboxFolderMapping.upsert({
                where: { email_connection_id_folder_path: { email_connection_id: connection.id, folder_path: folderPath } },
                update: {},
                create: {
                    email_connection_id: connection.id,
                    folder_path: folderPath,
                    enabled: isInbox,
                    last_synced_uid: isInbox ? connection.last_synced_uid : null,
                },
            });
        }

        const mappings = await prisma.mailboxFolderMapping.findMany({
            where: { email_connection_id: connection.id },
            orderBy: { folder_path: 'asc' },
        });
        return Response.json({ data: mappings });
    } catch (error) {
        console.error('Discover mailbox folders error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
