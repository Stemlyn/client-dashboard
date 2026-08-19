# Mailbox Folder Mapping Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the `Mailbox Mapping` settings stub with real per-IMAP-folder sync configuration — connected mailboxes can sync more than just INBOX, with each folder toggled on/off independently.

**Architecture:** A new `MailboxFolderMapping` table (one row per connection+folder) drives which folders `lib/imap-poll.ts` syncs and each folder's own UID cursor. Zero mapping rows for a connection means exactly today's behavior (INBOX only, using the connection's existing cursor) — the feature is fully opt-in per connection. The "which folders/cursors to sync" decision is a pure, unit-tested function; the actual IMAP I/O and Prisma writes stay in `lib/imap-poll.ts`, unchanged in spirit from today.

**Tech Stack:** Next.js 16 (App Router), TypeScript, Prisma (SQLite dev), `imapflow` (already a dependency, already used for the poller), `node --test` for pure-function tests.

---

### Task 1: `MailboxFolderMapping` schema + migration

**Files:**
- Modify: `prisma/schema.prisma`

- [ ] **Step 1: Add the `MailboxFolderMapping` model and `EmailConnection` back-relation**

Add this model near `EmailConnection`:

```prisma
model MailboxFolderMapping {
  id                  String   @id @default(uuid())
  email_connection_id String
  folder_path         String   // IMAP path as returned by ImapFlow's .list(), e.g. "INBOX", "INBOX/Sales"
  enabled             Boolean  @default(false)
  // Per-folder sync cursor. Null until this folder has been synced at
  // least once. See lib/imap-folder-sync.ts for why this exists instead
  // of reusing EmailConnection.last_synced_uid.
  last_synced_uid     Int?
  created_at          DateTime @default(now())
  updated_at          DateTime @updatedAt

  connection EmailConnection @relation(fields: [email_connection_id], references: [id], onDelete: Cascade)

  @@unique([email_connection_id, folder_path])
  @@index([email_connection_id])
  @@map("mailbox_folder_mappings")
}
```

Inside `model EmailConnection`, alongside its other relation lines, add:

```prisma
folder_mappings MailboxFolderMapping[]
```

- [ ] **Step 2: Run the migration**

Run: `npx prisma migrate dev --name add_mailbox_folder_mapping`
Expected: migration file created under `prisma/migrations/`, applies cleanly.

**Note:** this repo has known, pre-existing, unrelated schema/migration drift (several tables/columns in `schema.prisma` were never captured in migration history — first discovered in an earlier, unrelated sub-project's Task 6). If `migrate dev`'s auto-diff tries to bundle in unrelated drift (changes to tables/columns this task doesn't touch), do NOT let it — hand-write a scoped migration instead: `CREATE TABLE "mailbox_folder_mappings" (...)` plus its index and unique constraint, matching the SQLite column types Prisma would generate (`TEXT` for String/String? id and path columns, `INTEGER` for Boolean and Int?, `DATETIME` for the timestamps), applied via `npx prisma migrate deploy` after manually creating the migration folder/file. Confirm with `npx prisma migrate status` that the schema is in sync afterward either way.

- [ ] **Step 3: Commit**

```bash
git add prisma/schema.prisma prisma/migrations
git commit -m "feat(mailbox): add MailboxFolderMapping model + migration"
```

---

### Task 2: `lib/imap-folder-sync.ts` — pure sync-target resolution

**Files:**
- Create: `lib/imap-folder-sync.ts`
- Test: `lib/imap-folder-sync.test.ts`

This is the one piece of genuinely new logic that's worth unit-testing in isolation — everything else in this feature is either a live IMAP call (untestable without a real mailbox, same as the rest of `lib/imap-poll.ts` today) or a thin CRUD route.

- [ ] **Step 1: Write the failing tests**

```ts
// lib/imap-folder-sync.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveFolderSyncTargets } from './imap-folder-sync.ts';

test('zero mappings: syncs INBOX only, using the connection cursor', () => {
    const targets = resolveFolderSyncTargets({ last_synced_uid: 42 }, []);
    assert.deepEqual(targets, [
        { folderPath: 'INBOX', sinceUid: 42, cursorTarget: { type: 'connection' } },
    ]);
});

test('zero mappings, never-synced connection: sinceUid is null', () => {
    const targets = resolveFolderSyncTargets({ last_synced_uid: null }, []);
    assert.deepEqual(targets, [
        { folderPath: 'INBOX', sinceUid: null, cursorTarget: { type: 'connection' } },
    ]);
});

test('mappings exist: only enabled ones are synced', () => {
    const targets = resolveFolderSyncTargets(
        { last_synced_uid: 999 },
        [
            { id: 'm1', folder_path: 'INBOX', enabled: true, last_synced_uid: 10 },
            { id: 'm2', folder_path: 'INBOX/Sales', enabled: false, last_synced_uid: null },
            { id: 'm3', folder_path: 'INBOX/Support', enabled: true, last_synced_uid: 5 },
        ]
    );
    assert.deepEqual(targets, [
        { folderPath: 'INBOX', sinceUid: 10, cursorTarget: { type: 'mapping', mappingId: 'm1' } },
        { folderPath: 'INBOX/Support', sinceUid: 5, cursorTarget: { type: 'mapping', mappingId: 'm3' } },
    ]);
});

test('mappings exist: connection cursor is ignored entirely, even if set', () => {
    const targets = resolveFolderSyncTargets(
        { last_synced_uid: 999 },
        [{ id: 'm1', folder_path: 'INBOX', enabled: true, last_synced_uid: null }]
    );
    assert.deepEqual(targets, [
        { folderPath: 'INBOX', sinceUid: null, cursorTarget: { type: 'mapping', mappingId: 'm1' } },
    ]);
});

test('mappings exist but all disabled: syncs nothing', () => {
    const targets = resolveFolderSyncTargets(
        { last_synced_uid: 5 },
        [{ id: 'm1', folder_path: 'INBOX', enabled: false, last_synced_uid: 3 }]
    );
    assert.deepEqual(targets, []);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test lib/imap-folder-sync.test.ts`
Expected: FAIL — `Cannot find module './imap-folder-sync.ts'`

- [ ] **Step 3: Implement**

```ts
// lib/imap-folder-sync.ts
//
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
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test lib/imap-folder-sync.test.ts`
Expected: `# pass 5`, `# fail 0`

- [ ] **Step 5: Commit**

```bash
git add lib/imap-folder-sync.ts lib/imap-folder-sync.test.ts
git commit -m "feat(mailbox): add pure folder-sync-target resolution"
```

---

### Task 3: Refactor `lib/imap-poll.ts` to sync per-folder

**Files:**
- Modify: `lib/imap-poll.ts` (full rewrite of `pollConnection`, `pollAllConnections` and its imports stay as-is)

**This is the highest-risk task in the plan** — it touches the live email-ingestion path. The zero-mappings behavior must be byte-for-byte equivalent to today's, since that's the path every existing connection takes until its owner opts in.

- [ ] **Step 1: Replace the file**

The current file (confirmed by reading it) has `pollConnection` do everything inline inside one `try` block scoped to a single `client.getMailboxLock('INBOX')`. This refactor extracts the per-folder fetch-and-ingest loop into `syncFolder`, and makes `pollConnection` loop over `resolveFolderSyncTargets(...)`'s output, syncing each target and writing its cursor to the right place (the connection row, or a specific mapping row).

```ts
// lib/imap-poll.ts
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { prisma } from '@/lib/db';
import { decryptSecret } from '@/lib/crypto';
import { ingestInboundEmail } from '@/lib/ingest-email';
import { stripHtml } from '@/lib/html';
import type { IncomingAttachment } from '@/lib/attachment-persist';
import { resolveFolderSyncTargets, type FolderSyncTarget } from '@/lib/imap-folder-sync';

export interface PollResult {
    connectionId: string;
    fetched: number;
    error?: string;
}

// First-ever sync doesn't backfill the whole mailbox history — just enough
// recent mail that the Inbox isn't empty. Every poll after that is a real
// incremental sync from the last UID actually seen.
const INITIAL_BACKFILL = 10;

interface ConnectionForSync {
    id: string;
    tenant_id: string;
    email_address: string;
}

/**
 * Syncs one IMAP folder against one cursor, ingesting every new message
 * through the same routing/SLA path as every other source. Returns the
 * highest UID seen (or the prior cursor unchanged if nothing new arrived)
 * so the caller can persist it wherever this target's cursor lives — this
 * function never writes to the database itself, only reads/fetches IMAP.
 */
async function syncFolder(
    client: ImapFlow,
    connection: ConnectionForSync,
    target: FolderSyncTarget
): Promise<{ fetched: number; highestUid: number }> {
    let fetched = 0;
    const lock = await client.getMailboxLock(target.folderPath);
    try {
        const mailboxStatus = client.mailbox;
        const uidNext = mailboxStatus && typeof mailboxStatus === 'object' ? mailboxStatus.uidNext : undefined;
        const startUid = target.sinceUid
            ? target.sinceUid + 1
            : Math.max(1, (uidNext ?? 1) - INITIAL_BACKFILL);

        let highestUid = target.sinceUid ?? 0;

        for await (const msg of client.fetch(
            `${startUid}:*`,
            { uid: true, source: true },
            { uid: true }
        )) {
            if (!msg.source) continue;
            const parsed = await simpleParser(msg.source);

            const messageId = parsed.messageId || `imap-${connection.id}-${msg.uid}`;
            const references = Array.isArray(parsed.references) ? parsed.references[0] : parsed.references;
            const fromAddr = parsed.from?.value?.[0];

            // Prefer the real HTML part when the sender's client sent one —
            // the plain-text alternative often carries visible
            // "Label <mailto:...>" / "<tel:...>" URL annotations (common in
            // corporate signature blocks) that read as garbled raw markup
            // when shown as-is instead of as an actual link.
            const htmlBody = typeof parsed.html === 'string' ? parsed.html : null;
            const textBody = parsed.text ?? (htmlBody ? stripHtml(htmlBody) : null);

            // Only real attachments — inline images referenced by the
            // HTML body itself (cid:/related) are already part of
            // content_html and would otherwise show up twice.
            const attachments: IncomingAttachment[] = (parsed.attachments ?? [])
                .filter((a) => a.contentDisposition !== 'inline')
                .map((a) => ({
                    filename: a.filename || 'attachment',
                    contentType: a.contentType,
                    contentBase64: Buffer.from(a.content).toString('base64'),
                }));

            await ingestInboundEmail(connection.tenant_id, {
                external_message_id: messageId,
                external_thread_id: references || messageId,
                subject: parsed.subject ?? null,
                content: textBody,
                content_html: htmlBody,
                source: connection.email_address,
                from_address: fromAddr?.address ?? null,
                from_name: fromAddr?.name ?? null,
                attachments,
            });

            fetched += 1;
            if (msg.uid > highestUid) highestUid = msg.uid;
        }

        return { fetched, highestUid };
    } finally {
        lock.release();
    }
}

/**
 * Polls one connected mailbox for messages newer than the last synced UID
 * in each of its enabled folders (or just INBOX, if no MailboxFolderMapping
 * rows exist for it yet — see lib/imap-folder-sync.ts). UID-based (not date
 * or \Seen flag) because it's the only IMAP-native way to know "have I
 * already processed this message" that survives the user reading mail in a
 * real client too.
 */
export async function pollConnection(connectionId: string): Promise<PollResult> {
    const connection = await prisma.emailConnection.findUnique({
        where: { id: connectionId },
        include: { folder_mappings: true },
    });
    if (!connection || connection.status !== 'CONNECTED') {
        return { connectionId, fetched: 0 };
    }

    const client = new ImapFlow({
        host: connection.imap_host,
        port: connection.imap_port,
        secure: connection.imap_encryption !== 'NONE',
        auth: {
            user: connection.imap_username,
            pass: decryptSecret(connection.imap_password_encrypted),
        },
        logger: false,
    });

    const targets = resolveFolderSyncTargets(connection, connection.folder_mappings);
    let totalFetched = 0;
    let lastError: string | null = null;

    try {
        await client.connect();

        for (const target of targets) {
            try {
                const { fetched, highestUid } = await syncFolder(client, connection, target);
                totalFetched += fetched;

                if (target.cursorTarget.type === 'connection') {
                    await prisma.emailConnection.update({
                        where: { id: connection.id },
                        data: { last_synced_uid: highestUid },
                    });
                } else {
                    await prisma.mailboxFolderMapping.update({
                        where: { id: target.cursorTarget.mappingId },
                        data: { last_synced_uid: highestUid },
                    });
                }
            } catch (folderError) {
                // One folder's failure (deleted folder, permission change)
                // doesn't abort the rest — same isolation principle as
                // pollAllConnections not letting one connection's failure
                // stop the others below.
                lastError = folderError instanceof Error ? folderError.message : `Unknown error syncing ${target.folderPath}`;
            }
        }

        await client.logout();
        await prisma.emailConnection.update({
            where: { id: connection.id },
            data: { last_synced_at: new Date(), last_error: lastError },
        });
        return { connectionId, fetched: totalFetched, error: lastError ?? undefined };
    } catch (error) {
        const message = error instanceof Error ? error.message : 'Unknown IMAP error';
        // Deliberately does NOT touch `status` — a transient receive-side
        // failure shouldn't disable sending, which gates on that same field.
        await prisma.emailConnection
            .update({ where: { id: connectionId }, data: { last_error: message } })
            .catch(() => {});
        try {
            client.close();
        } catch {
            // already closed/never opened — nothing to do
        }
        return { connectionId, fetched: totalFetched, error: message };
    }
}

export async function pollAllConnections(tenantId?: string): Promise<PollResult[]> {
    const connections = await prisma.emailConnection.findMany({
        where: { status: 'CONNECTED', ...(tenantId ? { tenant_id: tenantId } : {}) },
    });
    const results: PollResult[] = [];
    for (const connection of connections) {
        results.push(await pollConnection(connection.id));
    }
    return results;
}
```

**Known, deliberate behavior change from today, even on the zero-mappings path:** the original code updated `last_synced_uid` and `last_error: null` in one atomic Prisma call. This version splits it into a per-target cursor update, then a separate final `last_synced_at`/`last_error` update. Functionally equivalent for SQLite at this scale (no concurrent writers to race against), but not byte-identical in database-call sequencing — this is intentional and required to support multiple folders' cursors, not an oversight.

- [ ] **Step 2: Typecheck**

Run: `npx tsc --noEmit`
Expected: clean.

- [ ] **Step 3: Run the existing pure-function test suite**

Run: `node --test lib/imap-folder-sync.test.ts`
Expected: `# pass 5`, `# fail 0` (unaffected by this task — confirms nothing about the pure resolver broke).

- [ ] **Step 4: Commit**

```bash
git add lib/imap-poll.ts
git commit -m "feat(mailbox): sync per-folder using resolveFolderSyncTargets"
```

---

### Task 4: API routes for folder mappings

**Files:**
- Create: `app/api/settings/email-connections/[id]/folders/route.ts`
- Create: `app/api/settings/email-connections/[id]/folders/discover/route.ts`
- Create: `app/api/settings/email-connections/[id]/folders/[mappingId]/route.ts`

Mirrors the existing `email-connections/[id]/**` route conventions: `NEXT_PUBLIC_MOCK_TENANT_ID` for tenant scoping, a fetch-then-compare-tenant_id check before any mutation (same pattern as an earlier sub-project's Task 14 fix, not the original unguarded version), plain `console.error` + 500 on unexpected failures.

- [ ] **Step 1: List route**

```ts
// app/api/settings/email-connections/[id]/folders/route.ts
import { prisma } from '@/lib/db';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const tenantId = process.env.NEXT_PUBLIC_MOCK_TENANT_ID;
        const { id } = await params;

        const connection = await prisma.emailConnection.findUnique({ where: { id } });
        if (!connection || connection.tenant_id !== tenantId) {
            return Response.json({ error: 'Connection not found' }, { status: 404 });
        }

        const mappings = await prisma.mailboxFolderMapping.findMany({
            where: { email_connection_id: id },
            orderBy: { folder_path: 'asc' },
        });
        return Response.json({ data: mappings });
    } catch (error) {
        console.error('List mailbox folders error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
```

- [ ] **Step 2: Discover route**

```ts
// app/api/settings/email-connections/[id]/folders/discover/route.ts
import { ImapFlow } from 'imapflow';
import { prisma } from '@/lib/db';
import { decryptSecret } from '@/lib/crypto';

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const tenantId = process.env.NEXT_PUBLIC_MOCK_TENANT_ID;
        const { id } = await params;

        const connection = await prisma.emailConnection.findUnique({ where: { id } });
        if (!connection || connection.tenant_id !== tenantId) {
            return Response.json({ error: 'Connection not found' }, { status: 404 });
        }

        const client = new ImapFlow({
            host: connection.imap_host,
            port: connection.imap_port,
            secure: connection.imap_encryption !== 'NONE',
            auth: {
                user: connection.imap_username,
                pass: decryptSecret(connection.imap_password_encrypted),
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
```

**Verify before implementing:** confirm the Prisma-generated compound-unique input type name for `@@unique([email_connection_id, folder_path])` is actually `email_connection_id_folder_path` — this is Prisma's standard `<field1>_<field2>` naming when no explicit `@@unique(..., name: "...")` is given (matches the schema in Task 1, which doesn't specify one), but confirm against the generated client types (`node_modules/@prisma/client`) rather than assuming, since a typo here fails at compile time via `tsc`, not silently.

- [ ] **Step 3: Toggle route**

```ts
// app/api/settings/email-connections/[id]/folders/[mappingId]/route.ts
import { prisma } from '@/lib/db';

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string; mappingId: string }> }) {
    try {
        const tenantId = process.env.NEXT_PUBLIC_MOCK_TENANT_ID;
        const { id, mappingId } = await params;

        const connection = await prisma.emailConnection.findUnique({ where: { id } });
        if (!connection || connection.tenant_id !== tenantId) {
            return Response.json({ error: 'Connection not found' }, { status: 404 });
        }

        const mapping = await prisma.mailboxFolderMapping.findUnique({ where: { id: mappingId } });
        if (!mapping || mapping.email_connection_id !== id) {
            return Response.json({ error: 'Folder mapping not found' }, { status: 404 });
        }

        const body = await request.json();
        if (typeof body.enabled !== 'boolean') {
            return Response.json({ error: 'enabled must be a boolean' }, { status: 400 });
        }

        const updated = await prisma.mailboxFolderMapping.update({
            where: { id: mappingId },
            data: { enabled: body.enabled },
        });
        return Response.json({ data: updated });
    } catch (error) {
        console.error('Update mailbox folder mapping error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
```

- [ ] **Step 4: Typecheck**

Run: `npx tsc --noEmit`
Expected: clean.

- [ ] **Step 5: Commit**

```bash
git add app/api/settings/email-connections
git commit -m "feat(mailbox): add folder mapping list/discover/toggle API routes"
```

---

### Task 5: Mailbox Mapping settings page

**Files:**
- Modify: `app/(dashboard)/settings/email/mailboxes/page.tsx` (replace the `ComingSoon` stub entirely)

No `layout.tsx` change needed — the nav entry (`{ name: 'Mailbox Mapping', href: '/settings/email/mailboxes' }`) already exists.

- [ ] **Step 1: Replace the page**

```tsx
// app/(dashboard)/settings/email/mailboxes/page.tsx
"use client";

import { useEffect, useState, useCallback } from 'react';
import { FolderSync, RefreshCw } from 'lucide-react';
import { cn } from '@/components/ui/dashboard-components';
import { useToast } from '@/components/ui/toast';

interface ConnectionOption {
    id: string;
    email_address: string;
    display_name: string | null;
}

interface FolderMapping {
    id: string;
    folder_path: string;
    enabled: boolean;
}

export default function MailboxMappingPage() {
    const [connections, setConnections] = useState<ConnectionOption[] | null>(null);
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [mappings, setMappings] = useState<FolderMapping[] | null>(null);
    const [discovering, setDiscovering] = useState(false);
    const [actingOn, setActingOn] = useState<string | null>(null);
    const { showToast } = useToast();

    useEffect(() => {
        fetch('/api/settings/email-connections')
            .then((r) => r.json())
            .then((body) => {
                const list: ConnectionOption[] = body.data || [];
                setConnections(list);
                if (list.length > 0) setSelectedId(list[0].id);
            });
    }, []);

    const loadMappings = useCallback((connectionId: string) => {
        setMappings(null);
        fetch(`/api/settings/email-connections/${connectionId}/folders`)
            .then((r) => r.json())
            .then((body) => setMappings(body.data || []));
    }, []);

    useEffect(() => {
        if (selectedId) loadMappings(selectedId);
    }, [selectedId, loadMappings]);

    const handleDiscover = async () => {
        if (!selectedId) return;
        setDiscovering(true);
        try {
            const res = await fetch(`/api/settings/email-connections/${selectedId}/folders/discover`, { method: 'POST' });
            const body = await res.json();
            if (!res.ok) {
                showToast(body.error || 'Failed to list folders.', 'error');
                return;
            }
            setMappings(body.data);
            showToast(`Found ${body.data.length} folder${body.data.length === 1 ? '' : 's'}.`, 'success');
        } catch {
            showToast('Network error while listing folders.', 'error');
        } finally {
            setDiscovering(false);
        }
    };

    const handleToggle = async (mappingId: string, enabled: boolean) => {
        if (!selectedId) return;
        setActingOn(mappingId);
        try {
            const res = await fetch(`/api/settings/email-connections/${selectedId}/folders/${mappingId}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ enabled }),
            });
            if (!res.ok) {
                showToast('Failed to update folder.', 'error');
                return;
            }
            setMappings((prev) => prev?.map((m) => (m.id === mappingId ? { ...m, enabled } : m)) ?? null);
        } catch {
            showToast('Network error while updating folder.', 'error');
        } finally {
            setActingOn(null);
        }
    };

    return (
        <div className="flex flex-col gap-6">
            <div>
                <h2 className="text-xl font-bold tracking-tight">Mailbox Mapping</h2>
                <p className="text-zinc-500 text-sm">Choose which folders on each connected mailbox get synced into Stemlyn.</p>
            </div>

            {connections === null ? (
                <div className="text-sm text-zinc-500 py-8 text-center">Loading…</div>
            ) : connections.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-3 py-20 border border-dashed border-zinc-800/50 rounded-2xl text-zinc-600">
                    <FolderSync size={28} />
                    <span className="text-sm">Connect a mailbox first, then configure its folders here.</span>
                </div>
            ) : (
                <>
                    {connections.length > 1 && (
                        <select
                            value={selectedId ?? ''}
                            onChange={(e) => setSelectedId(e.target.value)}
                            className="w-fit px-3 py-2 rounded-lg bg-zinc-900/50 border border-zinc-800 text-sm text-zinc-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                        >
                            {connections.map((c) => (
                                <option key={c.id} value={c.id}>{c.display_name || c.email_address}</option>
                            ))}
                        </select>
                    )}

                    {mappings === null ? (
                        <div className="text-sm text-zinc-500 py-8 text-center">Loading…</div>
                    ) : mappings.length === 0 ? (
                        <div className="flex flex-col items-center justify-center gap-3 py-16 border border-dashed border-zinc-800/50 rounded-2xl text-zinc-600">
                            <FolderSync size={28} />
                            <span className="text-sm">This mailbox&apos;s folders haven&apos;t been listed yet.</span>
                            <button
                                onClick={handleDiscover}
                                disabled={discovering}
                                className="flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 active:scale-[0.97] text-black font-bold text-sm transition-all duration-150 disabled:opacity-50"
                            >
                                {discovering ? 'Listing…' : 'Discover Folders'}
                            </button>
                        </div>
                    ) : (
                        <div className="flex flex-col gap-3">
                            <div className="flex items-center justify-between">
                                <span className="text-xs text-zinc-500">{mappings.length} folder{mappings.length === 1 ? '' : 's'} found</span>
                                <button
                                    onClick={handleDiscover}
                                    disabled={discovering}
                                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-300 border border-zinc-700 hover:bg-zinc-800 active:scale-[0.97] transition-all duration-150 disabled:opacity-50"
                                >
                                    <RefreshCw size={12} className={discovering ? 'animate-spin' : ''} />
                                    {discovering ? 'Rescanning…' : 'Rescan folders'}
                                </button>
                            </div>
                            {mappings.map((m) => (
                                <div key={m.id} className="flex items-center justify-between gap-4 p-4 rounded-xl border border-zinc-800/50 bg-zinc-900/30">
                                    <span className="text-sm font-mono text-zinc-200">{m.folder_path}</span>
                                    <button
                                        onClick={() => handleToggle(m.id, !m.enabled)}
                                        disabled={actingOn === m.id}
                                        className={cn(
                                            'px-3 py-1.5 rounded-lg text-xs font-medium border transition-all duration-150 active:scale-[0.97] disabled:opacity-50',
                                            m.enabled
                                                ? 'text-emerald-400 border-emerald-500/20 hover:bg-emerald-500/10'
                                                : 'text-zinc-400 border-zinc-700 hover:bg-zinc-800'
                                        )}
                                    >
                                        {actingOn === m.id ? '…' : m.enabled ? 'Syncing' : 'Not syncing'}
                                    </button>
                                </div>
                            ))}
                        </div>
                    )}
                </>
            )}
        </div>
    );
}
```

- [ ] **Step 2: Typecheck**

Run: `npx tsc --noEmit`
Expected: clean.

- [ ] **Step 3: Commit**

```bash
git add "app/(dashboard)/settings/email/mailboxes/page.tsx"
git commit -m "feat(mailbox): replace Mailbox Mapping stub with real per-folder UI"
```

---

### Task 6: End-to-end manual verification

**Files:** none new — verification only.

- [ ] **Step 1: Run the full test suite**

Run: `node --test lib/imap-folder-sync.test.ts`
Expected: `# pass 5`, `# fail 0`.

- [ ] **Step 2: Typecheck**

Run: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 3: Lint**

Run: `npx eslint lib/imap-folder-sync.ts lib/imap-folder-sync.test.ts lib/imap-poll.ts app/api/settings/email-connections "app/(dashboard)/settings/email/mailboxes"`
Expected: no new errors or warnings in this task's own files (fix any that appear).

- [ ] **Step 4: Verify the zero-mappings path is unaffected**

Against a connection with no `MailboxFolderMapping` rows (the default for every existing connection), confirm `pollConnection` still only syncs INBOX and behaves identically to before this plan — check via direct DB query that no `mailbox_folder_mappings` rows exist for that connection, then confirm a manual poll (or the existing "Sync Now" button) still only pulls INBOX mail and updates `EmailConnection.last_synced_uid` as before.

- [ ] **Step 5: Manual browser pass — the opt-in path**

With a real or test IMAP mailbox connected: open Settings → Email → Mailbox Mapping, click "Discover Folders," confirm the real folder list appears with INBOX pre-enabled and others disabled, toggle a non-INBOX folder on, trigger a sync (Sync Now on the Connections page, or wait for the 30s in-process poller), and confirm mail from the newly-enabled folder starts appearing as tickets while the toggled-off folders don't.

- [ ] **Step 6: Report results** — no commit for this task (verification only).
