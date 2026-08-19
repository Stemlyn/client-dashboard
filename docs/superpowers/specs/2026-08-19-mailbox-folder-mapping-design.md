# Mailbox Folder Mapping — Design

**Goal:** Replace the `Mailbox Mapping` settings stub with real per-IMAP-folder sync configuration — which folders on a connected mailbox get synced.

**Context:** Today `lib/imap-poll.ts` hardcodes `client.getMailboxLock('INBOX')` — every connected mailbox only ever syncs its INBOX, full stop. No folder concept exists anywhere in the schema or sync code. `app/(dashboard)/settings/email/mailboxes/page.tsx` is a `ComingSoon` stub whose own copy ("Per-folder sync mapping isn't built yet") is literally this feature.

**Non-goals:** No per-folder purpose override. An earlier draft of this design proposed one, but it doesn't connect to anything real: `EmailConnection.purpose` is used exclusively to pick which mailbox sends *outbound* replies (`lib/automation.ts`'s `purposeForDepartment` → department name → a connection with matching purpose); inbound routing (`resolveDepartment`) is purely keyword-based over message content, with no dependency on which mailbox or folder a message arrived through. A folder-level purpose override would need new plumbing through every outbound-send call site to mean anything — a separate, larger change, not a natural extension of this table. Cut entirely rather than shipped as something that looks configurable but does nothing. Also no nested/hierarchical folder tree UI (a flat list of paths is enough — IMAP folder counts on a typical mailbox are small), no bulk import/export, no automatic re-discovery on a timer (manual "Rescan folders" only).

---

## Data model

New model, one row per (connection, folder):

```prisma
model MailboxFolderMapping {
  id                  String   @id @default(uuid())
  email_connection_id String
  folder_path         String   // IMAP path as returned by ImapFlow's .list(), e.g. "INBOX", "INBOX/Sales"
  enabled             Boolean  @default(false)
  // Per-folder sync cursor — see "Why per-folder cursors" below. Null until
  // this folder has been synced at least once.
  last_synced_uid     Int?
  created_at          DateTime @default(now())
  updated_at          DateTime @updatedAt

  connection EmailConnection @relation(fields: [email_connection_id], references: [id], onDelete: Cascade)

  @@unique([email_connection_id, folder_path])
  @@index([email_connection_id])
  @@map("mailbox_folder_mappings")
}
```

Add `folder_mappings MailboxFolderMapping[]` to `EmailConnection`. `EmailConnection.last_synced_uid` stays exactly as-is — it's the fallback cursor for the zero-mappings case (see below), not removed or migrated.

### Why per-folder cursors, and why this is fully backward-compatible

`last_synced_uid` today is one value on `EmailConnection`, because only one folder (INBOX) is ever synced. Multiple folders need independent "have I seen this UID" cursors — IMAP UIDs are only unique *within* a folder, not across a mailbox. Rather than migrate every existing connection's cursor into a new table, the sync path branches on whether any mapping rows exist at all:

- **A connection with zero `MailboxFolderMapping` rows** (every connection today, and any connection whose owner never opens the new settings page) is untouched — `pollConnection` takes exactly today's code path, INBOX only, `EmailConnection.last_synced_uid` as the cursor. No migration needed, no behavior change for anyone who doesn't opt in.
- **The first time someone opens the Mailbox Mapping page for a connection**, a "Discover Folders" action lists the mailbox's real folders (via `ImapFlow.list()` — nothing in the codebase calls this today) and creates one mapping row per folder. The row whose `folder_path === 'INBOX'` is seeded with the connection's *current* `last_synced_uid` and `enabled: true` (continuity — no re-fetching mail already synced under the old path). Every other discovered folder starts `enabled: false`, `last_synced_uid: null` (gets the normal `INITIAL_BACKFILL` treatment if later enabled).
- **From that point on**, this connection has mapping rows, so `pollConnection` takes the new per-folder path instead — `EmailConnection.last_synced_uid` is simply no longer read or written for that connection (harmless leftover value, not cleaned up, not a problem).

## Sync flow (`lib/imap-poll.ts`)

```
pollConnection(connectionId):
    load connection + its MailboxFolderMapping rows

    if mappings.length === 0:
        # exactly today's code path, unchanged
        sync 'INBOX' using connection.last_synced_uid as cursor
        update connection.last_synced_uid
    else:
        for each mapping where enabled:
            lock mapping.folder_path
            fetch UIDs since (mapping.last_synced_uid ?? backfill point)
            for each message:
                ingestInboundEmail(...)   # unchanged call — no purpose parameter, none exists today
            update mapping.last_synced_uid to the highest UID seen

    update connection.last_synced_at / last_error  # still connection-level status, both paths
```

One folder's fetch failing (deleted folder, permission change) logs and skips that folder only — doesn't abort the rest of the enabled folders in the same poll cycle. Mirrors how `pollAllConnections` already isolates one connection's failure from the others today (`lib/imap-poll.ts`).

## New API routes

- `POST /api/settings/email-connections/[id]/folders/discover` — opens a live `ImapFlow` connection (same credential-decrypt pattern already used in `pollConnection`, not the separate raw-socket `lib/imap-test.ts` auth-only tester), calls `.list()`, upserts one `MailboxFolderMapping` row per returned folder (idempotent — re-running "Rescan folders" later adds newly-created IMAP folders as new rows without touching existing rows' `enabled`/`last_synced_uid`). Returns the current full list of mappings for the connection.
- `GET /api/settings/email-connections/[id]/folders` — list existing mappings (no live IMAP call, just a DB read) for the page's normal load.
- `PATCH /api/settings/email-connections/[id]/folders/[mappingId]` — update `enabled` on one mapping. Fires on every toggle change from the UI (save-on-change, no batch save).

## UI (`app/(dashboard)/settings/email/mailboxes/page.tsx`, replacing the `ComingSoon` stub)

1. Connection picker at the top (only shown if the tenant has more than one connection; auto-selects the sole connection otherwise) — reuses the existing `GET /api/settings/email-connections` list.
2. If the selected connection has zero mapping rows: a "Discover Folders" button and explanatory copy ("List this mailbox's folders to configure per-folder sync"). Not auto-fired on page load — this is a real live network call against the user's mailbox, deserves an explicit click rather than firing silently every time the settings page opens.
3. Once mappings exist: a flat list, one row per `folder_path` — folder name and an enabled toggle. Fires an immediate PATCH on change, matching the Connections page's own established save-on-change convention — no new interaction pattern introduced.
4. A "Rescan folders" action re-runs discovery for newly-created IMAP folders, safe to click repeatedly (idempotent upsert, per above).

## Error handling
- Discovery fails (bad credentials, network, IMAP server rejects LIST) → toast with the error, zero rows created, page stays on the "Discover Folders" prompt.
- A PATCH to a single mapping failing → toast, that row's UI reverts to its last-known state on reload (standard fetch-error handling, matching every other settings page in this codebase).

## Testing
- Pure-logic pieces get `node --test` coverage: the "zero mappings → fallback to INBOX-only" branch decision in `pollConnection` (extracted as a small testable helper deciding which folders/cursors to sync given a connection + its mappings) — a deterministic function of already-in-scope data, same pattern as `lib/inbox-signals.ts` from the previous sub-project.
- The live `ImapFlow.list()` call and the actual multi-folder poll loop are verified manually against a real mailbox, the same way `lib/imap-poll.ts`'s existing IMAP calls are untested today (no IMAP test server in this repo) — this isn't a new testing gap this feature introduces, it's consistent with how the rest of the IMAP integration is already verified.

## Rollback
Fully additive — new table, new routes, new UI replacing a stub. The `pollConnection` branch on `mappings.length === 0` means no existing connection's behavior changes unless its owner explicitly visits the new page and clicks "Discover Folders." Revertable with `git revert` and a down-migration dropping the new table, same discipline as prior sub-projects.
