// Pure, no I/O — decides which IMAP folders to sync and which cursor each
// one reads/writes, given a connection and its configured folder mappings.
// Kept separate from lib/imap-poll.ts (which does the actual IMAP/DB I/O)
// so this decision logic is unit-testable without a real mailbox or database.

export interface FolderSyncTarget {
    folderPath: string;
    // null means "no cursor yet" — the caller does its normal initial-backfill
    // treatment rather than an incremental fetch from a specific UID.
    sinceUid: number | null;
    cursorTarget: { type: 'connection' } | { type: 'mapping'; mappingId: string };
}

interface ConnectionForResolve {
    last_synced_uid: number | null;
}

interface MappingForResolve {
    id: string;
    folder_path: string;
    enabled: boolean;
    last_synced_uid: number | null;
}

/**
 * Zero mapping rows (every connection today, and any connection whose
 * owner never opens the Mailbox Mapping settings page) means: sync INBOX
 * only, using the connection's own cursor — exactly today's behavior,
 * fully backward compatible. Once any mapping rows exist, they become the
 * sole source of truth for what to sync — the connection's own cursor is
 * no longer read or written for that connection. See
 * docs/superpowers/specs/2026-08-19-mailbox-folder-mapping-design.md.
 */
export function resolveFolderSyncTargets(
    connection: ConnectionForResolve,
    mappings: MappingForResolve[]
): FolderSyncTarget[] {
    if (mappings.length === 0) {
        return [{ folderPath: 'INBOX', sinceUid: connection.last_synced_uid, cursorTarget: { type: 'connection' } }];
    }

    return mappings
        .filter((mapping) => mapping.enabled)
        .map((mapping) => ({
            folderPath: mapping.folder_path,
            sinceUid: mapping.last_synced_uid,
            cursorTarget: { type: 'mapping', mappingId: mapping.id },
        }));
}
