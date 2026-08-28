# Microsoft 365 Shared Mailbox Connectivity Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Connect Microsoft 365 shared mailboxes (support@aitsun.in, info@aitsun.in — no login credentials of their own) to the existing email pipeline via app-only Microsoft Graph API access, so they sync and send exactly like an IMAP/SMTP mailbox does today, with zero changes to ticket creation, threading, or triage.

**Architecture:** A new `MicrosoftAppRegistration` model holds one tenant-wide Azure AD app credential (client-credentials grant, no per-mailbox OAuth). `EmailConnection` gains an `auth_type` discriminator; Graph-based connections skip the IMAP/SMTP fields entirely. `lib/graph-mail-poll.ts` and `lib/graph-mail-send.ts` are Graph-API analogues of the existing `lib/imap-poll.ts`/`lib/smtp-send.ts`, mapping onto the exact same `IngestEmailParams`/`SendEmailParams` shapes those already use — so `ingestInboundEmail`, ticket threading, and triage need zero changes.

**Tech Stack:** `@azure/msal-node` (client-credentials token acquisition), plain `fetch` against Microsoft Graph's REST API (no Graph SDK, matching this codebase's existing "plain fetch, no vendor SDK" convention), Prisma + SQLite, `node --test`.

**Explicit scope limitation (flagged, not silently decided):** Graph-sourced messages do not sync attachments in this pass — Graph attachment retrieval is a separate API call per message with its own complexity (large-attachment pagination, inline-vs-file distinction) and is left as clearly-scoped future work, matching this plan's own principle of not bundling unrelated scope. IMAP/SMTP attachment support is completely unaffected.

---

## File-by-file scope summary

**New:** `lib/graph-client.ts`, `lib/graph-mail-poll.ts`, `lib/graph-mail-send.ts`, `app/api/settings/microsoft-app-registration/route.ts`, `app/api/settings/microsoft-app-registration/test/route.ts`, `app/(dashboard)/settings/email/microsoft/page.tsx`.
**Modified:** `prisma/schema.prisma`, `lib/imap-poll.ts` (Task 1 only — non-null assertions to compile against the now-nullable IMAP columns, no behavior change), `lib/smtp-send.ts`, `instrumentation.ts`, `app/api/settings/email-connections/route.ts`, `app/api/settings/email-connections/[id]/route.ts` (Task 1 only, same reason), `app/api/settings/email-connections/[id]/test/route.ts` (Task 1 only, same reason), `app/api/settings/email-connections/[id]/folders/discover/route.ts` (Task 1 only, same reason), `app/api/settings/email-connections/[id]/sync/route.ts`, `app/(dashboard)/settings/email/new/page.tsx`, `app/(dashboard)/settings/email/page.tsx`, `app/(dashboard)/settings/email/[id]/edit/page.tsx`, `app/(dashboard)/settings/layout.tsx`, `lib/tickets/ticket-code.ts`, `types/work-item.ts`, `package.json`.
**Never touched:** `lib/ingest-email.ts`, `lib/ingest-whatsapp.ts`, `lib/ai/**`, anything WhatsApp-related. `lib/imap-poll.ts`'s own polling *logic* is untouched — the new Graph poll path (Task 6) is fully additive; only Task 1's type-level non-null assertions land in this file.

---

### Task 1: Prisma schema — `MicrosoftAppRegistration` + `EmailConnection` auth changes

**Files:**
- Modify: `prisma/schema.prisma`

- [ ] **Step 1: Add the `MicrosoftAppRegistration` model**

Find the `EmailConnection` model's closing brace (search for `@@map("email_connections")` followed by `}`) and insert this new model directly after it:

```prisma
model MicrosoftAppRegistration {
  id                      String    @id @default(uuid())
  tenant_id               String    @unique
  azure_tenant_id         String
  client_id               String
  client_secret_encrypted String
  status                  String    @default("PENDING") // PENDING | VERIFIED | ERROR
  last_error              String?
  last_verified_at        DateTime?
  created_at              DateTime  @default(now())
  updated_at              DateTime  @updatedAt

  tenant Tenant @relation(fields: [tenant_id], references: [id], onDelete: Cascade)

  @@map("microsoft_app_registrations")
}
```

- [ ] **Step 2: Add the back-relation on `Tenant`**

Find the `Tenant` model's relation list (it currently ends with `knowledge_items     KnowledgeItem[]` directly before the blank line and `@@map("tenants")`) and add a line directly after it:

```prisma
  knowledge_items     KnowledgeItem[]
  microsoft_app_registration MicrosoftAppRegistration?
```

- [ ] **Step 3: Add `auth_type` and `graph_delta_link` to `EmailConnection`, make IMAP/SMTP fields nullable**

Find the exact current `EmailConnection` model:

```prisma
model EmailConnection {
  id            String    @id @default(uuid())
  tenant_id     String
  email_address String
  display_name  String?
  status        String    @default("PENDING") // CONNECTED | ERROR | DISCONNECTED | PENDING
  // Which system task this mailbox sends as, e.g. RECOVERY | SUPPORT | SALES |
  // GENERAL, or a free-text custom label. Null = general-purpose only (the
  // fallback mailbox when no connection claims the requested purpose).
  purpose       String?
  last_error    String?
  last_synced_at DateTime?
  last_synced_uid Int?

  imap_host       String
  imap_port       Int
  imap_encryption String
  imap_username   String
  imap_password_encrypted String

  smtp_host       String
  smtp_port       Int
  smtp_encryption String
  smtp_username   String
  smtp_password_encrypted String

  created_at DateTime @default(now())
  updated_at DateTime @updatedAt

  tenant Tenant @relation(fields: [tenant_id], references: [id], onDelete: Cascade)
  folder_mappings MailboxFolderMapping[]

  @@unique([tenant_id, email_address])
  @@index([tenant_id])
  @@map("email_connections")
}
```

Replace with:

```prisma
model EmailConnection {
  id            String    @id @default(uuid())
  tenant_id     String
  email_address String
  display_name  String?
  status        String    @default("PENDING") // CONNECTED | ERROR | DISCONNECTED | PENDING
  // Which system task this mailbox sends as, e.g. RECOVERY | SUPPORT | SALES |
  // INFO | GENERAL, or a free-text custom label. Null = general-purpose only
  // (the fallback mailbox when no connection claims the requested purpose).
  purpose       String?
  last_error    String?
  last_synced_at DateTime?
  last_synced_uid Int?

  // IMAP_SMTP (default, every existing row) | MS_GRAPH_APP (a Microsoft 365
  // shared mailbox reached via app-only Graph API access — no IMAP/SMTP
  // credentials, see lib/graph-mail-poll.ts / lib/graph-mail-send.ts).
  auth_type String @default("IMAP_SMTP")

  // MS_GRAPH_APP only — Graph delta-query continuation token (the
  // @odata.deltaLink from the last successful sync), the Graph-native
  // equivalent of last_synced_uid. Null until the first successful sync.
  graph_delta_link String?

  // Required for IMAP_SMTP, always null for MS_GRAPH_APP.
  imap_host       String?
  imap_port       Int?
  imap_encryption String?
  imap_username   String?
  imap_password_encrypted String?

  smtp_host       String?
  smtp_port       Int?
  smtp_encryption String?
  smtp_username   String?
  smtp_password_encrypted String?

  created_at DateTime @default(now())
  updated_at DateTime @updatedAt

  tenant Tenant @relation(fields: [tenant_id], references: [id], onDelete: Cascade)
  folder_mappings MailboxFolderMapping[]

  @@unique([tenant_id, email_address])
  @@index([tenant_id])
  @@map("email_connections")
}
```

- [ ] **Step 4: Generate the migration (create-only, so it can be reviewed before applying)**

Run: `cd "/Users/rohanraj/AITSUN/centralized system /.worktrees/ms-graph-shared-mailbox" && npx prisma migrate dev --name add_microsoft_app_registration_and_graph_auth_type --create-only`

This is additive-and-relaxing only (one new table, one new FK, 2 new columns on `email_connections`, 10 existing columns relaxed from `NOT NULL` to nullable) — SQLite handles all of these as direct `ALTER TABLE`/`CREATE TABLE` without a table rebuild. Every existing `email_connections` row already has non-null values in the relaxed columns, so no data migration/backfill is needed. Expect a `CREATE TABLE "microsoft_app_registrations"`, `ALTER TABLE "email_connections" ADD COLUMN "auth_type"` (with the default so existing rows populate as `'IMAP_SMTP'`), `ALTER TABLE "email_connections" ADD COLUMN "graph_delta_link"`, and SQLite's usual column-relax pattern for the 10 nullable changes (Prisma's SQLite migrator either does direct `ALTER COLUMN`-equivalent statements or a table-rebuild-and-copy depending on Prisma version — either is fine, just confirm the generated SQL doesn't drop any data by reading the generated file before applying).

- [ ] **Step 5: Apply the migration**

Run: `npx prisma migrate dev`

Run: `npx prisma migrate diff --from-migrations prisma/migrations --to-schema prisma/schema.prisma --exit-code`
Expected: `No difference detected`, exit code 0.

- [ ] **Step 6: Fix the existing IMAP-consumer files that assumed these fields were always non-null**

Relaxing the 10 IMAP/SMTP columns to nullable breaks `tsc --noEmit` in exactly 4 files that read them as guaranteed-non-null today. Three of those four are fixed right here, in this task, because nothing else in this plan touches them (`lib/imap-poll.ts`, `app/api/settings/email-connections/[id]/route.ts`, `app/api/settings/email-connections/[id]/test/route.ts`, `app/api/settings/email-connections/[id]/folders/discover/route.ts`). The **fourth**, `lib/smtp-send.ts`, is deliberately left broken here — Task 9 rewrites that exact function to dispatch by `auth_type`, so fixing it now would just be redone.

All four files' current reads happen on code paths *intended* only for `IMAP_SMTP` connections (IMAP polling, IMAP connection testing, IMAP folder discovery, and — for the PATCH route — editing an existing connection's own IMAP detail fields). For `IMAP_SMTP` rows, the columns are guaranteed non-null by the `POST`/`PATCH` validation in `app/api/settings/email-connections/route.ts` (unchanged by this plan). A non-null assertion (`!`) documents that guarantee at the type level — **but only where an explicit `auth_type === 'IMAP_SMTP'` check actually enforces it first**. None of these 4 sites had any `auth_type` awareness before this plan (the column didn't exist), so each one below pairs the assertion with a real runtime guard, not just a type-level promise — without it, once Task 10 makes it possible for a `MS_GRAPH_APP` connection to exist and be `CONNECTED`, these functions would be reachable with genuinely-null fields and crash instead of failing cleanly.

**`lib/imap-poll.ts`** — find:
```ts
export async function pollAllConnections(tenantId?: string): Promise<PollResult[]> {
    const connections = await prisma.emailConnection.findMany({
        where: { status: 'CONNECTED', ...(tenantId ? { tenant_id: tenantId } : {}) },
    });
```
Replace with:
```ts
export async function pollAllConnections(tenantId?: string): Promise<PollResult[]> {
    const connections = await prisma.emailConnection.findMany({
        // auth_type filter added because MS_GRAPH_APP connections (see
        // lib/graph-mail-poll.ts) are polled by an entirely separate code
        // path — without this filter, a Graph connection would reach
        // pollConnection() below and crash on the now-nullable IMAP
        // fields it never populates.
        where: { status: 'CONNECTED', auth_type: 'IMAP_SMTP', ...(tenantId ? { tenant_id: tenantId } : {}) },
    });
```

Then find (inside `pollConnection`, the per-connection fetch):
```ts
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
```
Replace with:
```ts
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
```
(`pollAllConnections`'s new `auth_type` filter is what makes these assertions safe when reached through the periodic sweep or `pollAllConnections`-driven paths. `pollConnection(id)` itself is also called directly — by the manual "Sync Now" route, Task 7 — with an arbitrary id; Task 7's own change makes that call site branch on `auth_type` before ever calling this function, so it's covered too. `pollConnection` doesn't need its own redundant `auth_type` check beyond the assertions here, since both of its current callers now guarantee it.)

**`app/api/settings/email-connections/[id]/test/route.ts`** — find:
```ts
        const ownership = await requireOwnedConnection(id, sessionUser.tenant_id);
        if ('error' in ownership) return ownership.error;
        const { connection } = ownership;

        const result = await testImapConnection({
            host: connection.imap_host,
            port: connection.imap_port,
            username: connection.imap_username,
            password: decryptSecret(connection.imap_password_encrypted),
        });
```
Replace with:
```ts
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
```

**`app/api/settings/email-connections/[id]/folders/discover/route.ts`** — find:
```ts
        const ownership = await requireOwnedConnection(id, sessionUser.tenant_id);
        if ('error' in ownership) return ownership.error;
        const { connection } = ownership;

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
```
Replace with:
```ts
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
```

**`app/api/settings/email-connections/[id]/route.ts`** — find (the start of the `PATCH` handler's `editingDetails` branch):
```ts
        const editingDetails = Object.keys(body).some((key) => CONNECTION_DETAIL_FIELDS.has(key));
        if (editingDetails) {
            if ('email_address' in body) {
```
Replace with:
```ts
        const editingDetails = Object.keys(body).some((key) => CONNECTION_DETAIL_FIELDS.has(key));
        if (editingDetails) {
            if (existing.auth_type !== 'IMAP_SMTP') {
                return Response.json({ error: 'IMAP/SMTP detail fields cannot be edited on a Microsoft Graph connection' }, { status: 400 });
            }
            if ('email_address' in body) {
```

Then find:
```ts
            const nextImapPassword: string = body.imap_password
                ? body.imap_password
                : decryptSecret(existing.imap_password_encrypted);
```
Replace with:
```ts
            const nextImapPassword: string = body.imap_password
                ? body.imap_password
                : decryptSecret(existing.imap_password_encrypted!);
```

- [ ] **Step 7: Verify**

Run: `npx tsc --noEmit`
Expected: exactly 2 remaining errors, both in `lib/smtp-send.ts` (`TS2769` on the `nodemailer.createTransport` call and `TS2345` on `decryptSecret(connection.smtp_password_encrypted)`) — this is the one deliberately-deferred file, fixed by Task 9. If any error appears anywhere else, stop and fix it here rather than deferring further; the only sanctioned gap between now and Task 9 is these exact 2 lines in `smtp-send.ts`.

- [ ] **Step 8: Full test suite sanity check**

Run: `find . -name "*.test.ts" -not -path "*/node_modules/*" | xargs node --test 2>&1 | tail -15`
Expected: 146 passing, 0 failing (unchanged — this task adds no test-relevant logic; the 2 known tsc errors above don't stop `node --test` from running the files that do compile).

- [ ] **Step 9: Commit**

```bash
git add prisma/schema.prisma prisma/migrations lib/imap-poll.ts "app/api/settings/email-connections/[id]/route.ts" "app/api/settings/email-connections/[id]/test/route.ts" "app/api/settings/email-connections/[id]/folders/discover/route.ts"
git commit -m "feat(email): add MicrosoftAppRegistration model and EmailConnection auth_type for Graph-based shared mailboxes"
```

---

### Task 2: Install `@azure/msal-node`

**Files:**
- Modify: `package.json`, `package-lock.json`

- [ ] **Step 1: Install**

Run: `cd "/Users/rohanraj/AITSUN/centralized system /.worktrees/ms-graph-shared-mailbox" && npm install @azure/msal-node`

Confirms clean — no conflicting dependency exists today, and `@azure/msal-node` ships its own TypeScript types (no separate `@types/` package needed).

- [ ] **Step 2: Verify**

Run: `npx tsc --noEmit` — expect clean.

- [ ] **Step 3: Commit**

```bash
git add package.json package-lock.json
git commit -m "chore: add @azure/msal-node for Microsoft Graph app-only auth"
```

---

### Task 3: `lib/graph-client.ts` — MSAL token acquisition

**Files:**
- Create: `lib/graph-client.ts`
- Create: `lib/graph-client.test.ts`

This is the one place that talks to Azure AD. Every other Graph-touching file (`graph-mail-poll.ts`, `graph-mail-send.ts`, the app-registration test route) calls `getGraphToken(tenantId)` and never constructs an MSAL client itself.

- [ ] **Step 1: Write the failing test**

```ts
// lib/graph-client.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildGraphAuthConfig } from './graph-client.ts';

test('buildGraphAuthConfig: builds the correct MSAL authority URL from an Azure tenant id', () => {
    const config = buildGraphAuthConfig({
        azure_tenant_id: 'contoso-tenant-id',
        client_id: 'my-client-id',
        client_secret: 'my-client-secret',
    });
    assert.equal(config.auth.clientId, 'my-client-id');
    assert.equal(config.auth.clientSecret, 'my-client-secret');
    assert.equal(config.auth.authority, 'https://login.microsoftonline.com/contoso-tenant-id');
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `node --test lib/graph-client.test.ts`
Expected: FAIL — module doesn't exist yet.

- [ ] **Step 3: Implement**

```ts
// lib/graph-client.ts
import { ConfidentialClientApplication, type Configuration } from '@azure/msal-node';
import { prisma } from './db.ts';
import { decryptSecret } from './crypto.ts';

const GRAPH_DEFAULT_SCOPE = 'https://graph.microsoft.com/.default';

/**
 * Pure, no I/O — separated from getGraphToken so the MSAL config shape
 * itself is unit-testable without a real Azure tenant.
 */
export function buildGraphAuthConfig(creds: { azure_tenant_id: string; client_id: string; client_secret: string }): Configuration {
    return {
        auth: {
            clientId: creds.client_id,
            authority: `https://login.microsoftonline.com/${creds.azure_tenant_id}`,
            clientSecret: creds.client_secret,
        },
    };
}

// One ConfidentialClientApplication per tenant, reused across calls so
// MSAL's own internal token cache actually gets hit instead of acquiring
// a fresh token on every single call.
const clientsByTenant = new Map<string, ConfidentialClientApplication>();

/**
 * App-only (client-credentials) access token for Microsoft Graph, scoped
 * to this tenant's stored Azure AD app registration. Throws if no
 * registration exists or if Azure rejects the credentials — callers
 * (graph-mail-poll.ts, graph-mail-send.ts) are expected to catch and
 * surface that as a connection-level error, same as a bad IMAP password
 * surfaces today.
 */
export async function getGraphToken(tenantId: string): Promise<string> {
    const registration = await prisma.microsoftAppRegistration.findUnique({ where: { tenant_id: tenantId } });
    if (!registration) {
        throw new Error('No Microsoft App Registration configured for this tenant');
    }

    let client = clientsByTenant.get(tenantId);
    if (!client) {
        client = new ConfidentialClientApplication(
            buildGraphAuthConfig({
                azure_tenant_id: registration.azure_tenant_id,
                client_id: registration.client_id,
                client_secret: decryptSecret(registration.client_secret_encrypted),
            })
        );
        clientsByTenant.set(tenantId, client);
    }

    const result = await client.acquireTokenByClientCredential({ scopes: [GRAPH_DEFAULT_SCOPE] });
    if (!result?.accessToken) {
        throw new Error('Azure AD did not return an access token');
    }
    return result.accessToken;
}

/**
 * Called whenever a tenant's stored client secret changes (Task 5's save
 * handler) — an in-memory ConfidentialClientApplication built from the
 * old secret would otherwise keep being reused until process restart.
 */
export function invalidateGraphClient(tenantId: string): void {
    clientsByTenant.delete(tenantId);
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `node --test lib/graph-client.test.ts`
Expected: `# pass 1`

- [ ] **Step 5: Commit**

```bash
git add lib/graph-client.ts lib/graph-client.test.ts
git commit -m "feat(email): add lib/graph-client.ts for Microsoft Graph app-only token acquisition"
```

---

### Task 4: Microsoft App Registration settings API

**Files:**
- Create: `app/api/settings/microsoft-app-registration/route.ts`
- Create: `app/api/settings/microsoft-app-registration/test/route.ts`

Mirrors `app/api/settings/ai-providers/route.ts`'s exact GET/POST + separate test-route pattern, `SUPER_ADMIN`-gated (this stores a tenant-wide credential capable of reading/sending mail as any mailbox in the Azure tenant — the same guard level as the AI provider and Knowledge Base routes).

- [ ] **Step 1: `GET`/`POST` route**

```ts
// app/api/settings/microsoft-app-registration/route.ts
import { prisma } from '@/lib/db';
import { encryptSecret } from '@/lib/crypto';
import { invalidateGraphClient } from '@/lib/graph-client';
import { getSessionUser } from '@/core/auth/session';
import { requireRole, ForbiddenError } from '@/core/auth/rbac';

// Never include client_secret_encrypted in any API response.
const SAFE_FIELDS = {
    id: true,
    azure_tenant_id: true,
    client_id: true,
    status: true,
    last_error: true,
    last_verified_at: true,
    created_at: true,
    updated_at: true,
} as const;

/**
 * GET /api/settings/microsoft-app-registration
 *
 * At most one row per tenant (enforced by the schema's tenant_id @unique).
 * Returns null data if nothing is configured yet, rather than a 404 — the
 * settings page treats "not configured" as a normal, expected state.
 */
export async function GET() {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser || !sessionUser.tenant_id) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        try {
            requireRole(sessionUser.role, ['SUPER_ADMIN']);
        } catch (error) {
            if (error instanceof ForbiddenError) {
                return Response.json({ error: error.message }, { status: 403 });
            }
            throw error;
        }

        const registration = await prisma.microsoftAppRegistration.findUnique({
            where: { tenant_id: sessionUser.tenant_id },
            select: SAFE_FIELDS,
        });
        return Response.json({ data: registration });
    } catch (error) {
        console.error('Get Microsoft App Registration error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}

/**
 * POST /api/settings/microsoft-app-registration
 *
 * Upsert — one row per tenant. Saving new credentials always resets
 * status to PENDING (the "Test Connection" button on the settings page
 * is what flips it to VERIFIED), so a bad edit can't keep showing a
 * stale VERIFIED badge.
 */
export async function POST(request: Request) {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser || !sessionUser.tenant_id) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        try {
            requireRole(sessionUser.role, ['SUPER_ADMIN']);
        } catch (error) {
            if (error instanceof ForbiddenError) {
                return Response.json({ error: error.message }, { status: 403 });
            }
            throw error;
        }
        const tenantId = sessionUser.tenant_id;

        const body = await request.json();
        const { azure_tenant_id, client_id, client_secret } = body;

        if (!azure_tenant_id || !client_id || !client_secret) {
            return Response.json(
                { error: 'azure_tenant_id, client_id, and client_secret are all required' },
                { status: 400 }
            );
        }

        const registration = await prisma.microsoftAppRegistration.upsert({
            where: { tenant_id: tenantId },
            update: {
                azure_tenant_id,
                client_id,
                client_secret_encrypted: encryptSecret(client_secret),
                status: 'PENDING',
                last_error: null,
            },
            create: {
                tenant_id: tenantId,
                azure_tenant_id,
                client_id,
                client_secret_encrypted: encryptSecret(client_secret),
            },
            select: SAFE_FIELDS,
        });

        invalidateGraphClient(tenantId);

        return Response.json({ data: registration }, { status: 201 });
    } catch (error) {
        console.error('Save Microsoft App Registration error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
```

- [ ] **Step 2: Test-connection route**

```ts
// app/api/settings/microsoft-app-registration/test/route.ts
import { prisma } from '@/lib/db';
import { getGraphToken } from '@/lib/graph-client';
import { getSessionUser } from '@/core/auth/session';
import { requireRole, ForbiddenError } from '@/core/auth/rbac';

/**
 * POST /api/settings/microsoft-app-registration/test
 *
 * Acquires a real token and calls the lightest possible Graph endpoint
 * (GET /organization, which any valid app-only token can read) to
 * confirm the stored credentials actually work — mirrors the AI
 * Provider page's own healthCheck()-based "Test" button.
 */
export async function POST() {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser || !sessionUser.tenant_id) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        try {
            requireRole(sessionUser.role, ['SUPER_ADMIN']);
        } catch (error) {
            if (error instanceof ForbiddenError) {
                return Response.json({ error: error.message }, { status: 403 });
            }
            throw error;
        }
        const tenantId = sessionUser.tenant_id;

        try {
            const token = await getGraphToken(tenantId);
            const response = await fetch('https://graph.microsoft.com/v1.0/organization', {
                headers: { Authorization: `Bearer ${token}` },
            });

            if (!response.ok) {
                const message = `Graph API rejected the request: ${response.status} ${response.statusText}`;
                await prisma.microsoftAppRegistration.update({
                    where: { tenant_id: tenantId },
                    data: { status: 'ERROR', last_error: message },
                });
                return Response.json({ data: { healthy: false, error: message } });
            }

            await prisma.microsoftAppRegistration.update({
                where: { tenant_id: tenantId },
                data: { status: 'VERIFIED', last_error: null, last_verified_at: new Date() },
            });
            return Response.json({ data: { healthy: true } });
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error acquiring Graph token';
            await prisma.microsoftAppRegistration.update({
                where: { tenant_id: tenantId },
                data: { status: 'ERROR', last_error: message },
            }).catch(() => {});
            return Response.json({ data: { healthy: false, error: message } });
        }
    } catch (error) {
        console.error('Test Microsoft App Registration error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
```

- [ ] **Step 3: Typecheck**

Run: `npx tsc --noEmit` — expect clean.

- [ ] **Step 4: Commit**

```bash
git add app/api/settings/microsoft-app-registration
git commit -m "feat(email): add Microsoft App Registration settings API (GET/POST + test connection)"
```

---

### Task 5: Microsoft App Registration settings page + nav entry

**Files:**
- Create: `app/(dashboard)/settings/email/microsoft/page.tsx`
- Modify: `app/(dashboard)/settings/layout.tsx`

Mirrors `app/(dashboard)/settings/ai/page.tsx`'s exact structure: a card showing the current state (or an empty state), a form, a Test button.

- [ ] **Step 1: The settings page**

```tsx
// app/(dashboard)/settings/email/microsoft/page.tsx
"use client";

import { useEffect, useState, useCallback } from 'react';
import { CloudCog, CheckCircle2, RefreshCw, XCircle } from 'lucide-react';
import { useToast } from '@/components/ui/toast';

interface RegistrationSummary {
    id: string;
    azure_tenant_id: string;
    client_id: string;
    status: 'PENDING' | 'VERIFIED' | 'ERROR';
    last_error: string | null;
    last_verified_at: string | null;
}

const STATUS_META: Record<RegistrationSummary['status'], { icon: React.ElementType; label: string; color: string }> = {
    VERIFIED: { icon: CheckCircle2, label: 'Verified', color: 'text-emerald-400' },
    ERROR: { icon: XCircle, label: 'Connection Failed', color: 'text-rose-400' },
    PENDING: { icon: RefreshCw, label: 'Not tested yet', color: 'text-amber-500' },
};

function Field({
    label, placeholder, type = 'text', value, onChange,
}: {
    label: string;
    placeholder: string;
    type?: string;
    value: string;
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
}) {
    return (
        <div className="flex flex-col gap-1.5">
            <label className="text-xs text-zinc-500">{label}</label>
            <input
                type={type}
                placeholder={placeholder}
                value={value}
                onChange={onChange}
                autoComplete="off"
                className="px-3 py-2 rounded-lg bg-zinc-900/50 border border-zinc-800 text-sm text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            />
        </div>
    );
}

export default function MicrosoftAppRegistrationSettingsPage() {
    const [registration, setRegistration] = useState<RegistrationSummary | null | undefined>(undefined);
    const [azureTenantId, setAzureTenantId] = useState('');
    const [clientId, setClientId] = useState('');
    const [clientSecret, setClientSecret] = useState('');
    const [saving, setSaving] = useState(false);
    const [testing, setTesting] = useState(false);
    const { showToast } = useToast();

    const load = useCallback(() => {
        fetch('/api/settings/microsoft-app-registration')
            .then((r) => r.json())
            .then((body) => {
                setRegistration(body.data ?? null);
                if (body.data) {
                    setAzureTenantId(body.data.azure_tenant_id);
                    setClientId(body.data.client_id);
                }
            })
            .catch(() => showToast('Failed to load Microsoft App Registration.', 'error'));
    }, [showToast]);

    useEffect(() => {
        load();
    }, [load]);

    const canSave = azureTenantId.trim().length > 0 && clientId.trim().length > 0 && (clientSecret.trim().length > 0 || registration);

    const handleSave = async () => {
        if (!canSave) return;
        setSaving(true);
        try {
            const res = await fetch('/api/settings/microsoft-app-registration', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    azure_tenant_id: azureTenantId,
                    client_id: clientId,
                    client_secret: clientSecret,
                }),
            });
            const body = await res.json();
            if (!res.ok) {
                showToast(body.error || 'Failed to save app registration.', 'error');
                return;
            }
            showToast('App registration saved — run Test Connection to verify it.', 'success');
            setClientSecret('');
            load();
        } catch {
            showToast('Network error while saving.', 'error');
        } finally {
            setSaving(false);
        }
    };

    const handleTest = async () => {
        setTesting(true);
        try {
            const res = await fetch('/api/settings/microsoft-app-registration/test', { method: 'POST' });
            const body = await res.json();
            if (!res.ok) {
                showToast('Test failed to run.', 'error');
                return;
            }
            showToast(
                body.data.healthy ? 'Connected to Microsoft Graph successfully.' : (body.data.error || 'Connection failed.'),
                body.data.healthy ? 'success' : 'error'
            );
            load();
        } catch {
            showToast('Network error while testing.', 'error');
        } finally {
            setTesting(false);
        }
    };

    return (
        <div className="flex flex-col gap-6 max-w-2xl">
            <div>
                <h2 className="text-xl font-bold tracking-tight">Microsoft 365 App Registration</h2>
                <p className="text-zinc-500 text-sm">
                    One tenant-wide Azure AD app registration, used to connect Microsoft 365
                    shared mailboxes (support@, info@, etc.) — mailboxes with no login of
                    their own. Requires an Azure AD admin at your organization to register
                    an app and grant admin consent for application-level Mail.Read and
                    Mail.Send permissions before this can connect.
                </p>
            </div>

            {registration === undefined ? (
                <div className="text-sm text-zinc-500 py-8 text-center">Loading…</div>
            ) : (
                <div className="flex flex-col gap-3">
                    {registration && (
                        <div className="flex items-center justify-between gap-4 p-4 rounded-xl border border-zinc-800/50 bg-zinc-900/30">
                            <div className="flex flex-col gap-0.5">
                                <div className="flex items-center gap-2">
                                    {(() => {
                                        const meta = STATUS_META[registration.status];
                                        const Icon = meta.icon;
                                        return (
                                            <span className={`flex items-center gap-1 text-xs font-medium ${meta.color}`}>
                                                <Icon size={12} /> {meta.label}
                                            </span>
                                        );
                                    })()}
                                </div>
                                <span className="text-xs text-zinc-500">
                                    Client ID: {registration.client_id}
                                </span>
                                {registration.last_error && (
                                    <span className="text-xs text-rose-400">{registration.last_error}</span>
                                )}
                            </div>
                            <button
                                onClick={handleTest}
                                disabled={testing}
                                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-300 border border-zinc-700 hover:bg-zinc-800 active:scale-[0.97] transition-all duration-150 disabled:opacity-50"
                            >
                                <RefreshCw size={12} className={testing ? 'animate-spin' : ''} />
                                Test Connection
                            </button>
                        </div>
                    )}

                    {!registration && (
                        <div className="flex flex-col items-center justify-center gap-3 py-16 border border-dashed border-zinc-800/50 rounded-2xl text-zinc-600">
                            <CloudCog size={28} />
                            <span className="text-sm">No Microsoft App Registration configured yet.</span>
                        </div>
                    )}

                    <div className="flex flex-col gap-3 p-4 rounded-xl border border-zinc-800/50 bg-zinc-900/30">
                        <Field label="Azure Tenant ID" placeholder="00000000-0000-0000-0000-000000000000" value={azureTenantId} onChange={(e) => setAzureTenantId(e.target.value)} />
                        <Field label="Client ID (Application ID)" placeholder="00000000-0000-0000-0000-000000000000" value={clientId} onChange={(e) => setClientId(e.target.value)} />
                        <Field
                            label={registration ? 'Client Secret (leave blank to keep the saved one)' : 'Client Secret'}
                            placeholder="Client secret value"
                            type="password"
                            value={clientSecret}
                            onChange={(e) => setClientSecret(e.target.value)}
                        />
                        <button
                            onClick={handleSave}
                            disabled={saving || !canSave}
                            className="self-start px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 active:scale-[0.97] text-black font-bold text-sm transition-all duration-150 disabled:opacity-50"
                        >
                            {saving ? 'Saving…' : registration ? 'Save Changes' : 'Save'}
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
}
```

- [ ] **Step 2: Nav entry — its own SUPER_ADMIN-only group, not folded into Organization & Channels**

The backing API (Task 4) is deliberately `SUPER_ADMIN`-only — a tenant-wide mail-access credential, a different security class than a single mailbox's IMAP login (which `Email Connections`, `Organization & Channels`'s existing `roles: ['ORG_ADMIN', 'SUPER_ADMIN']`, correctly allows an ORG_ADMIN to manage). Putting this item in that group would show an ORG_ADMIN a clickable link that 403s on every request — exactly the failure mode the codebase already fixed once for the AI Provider page, which is why `'AI & Automation'` is its own `roles: ['SUPER_ADMIN']` group with a comment naming the API it matches. This item gets the same treatment: its own group, not a broader one it doesn't actually qualify for.

In `app/(dashboard)/settings/layout.tsx`, find the `'Organization & Channels'` group's closing and the start of `'AI & Automation'`:
```ts
    {
        label: 'Organization & Channels',
        roles: ['ORG_ADMIN', 'SUPER_ADMIN'],
        items: [
            { name: 'General Info & Branding' },
            { name: 'Email Connections', href: '/settings/email' },
            { name: 'Email Sync', href: '/settings/email/sync' },
            { name: 'WhatsApp Numbers', href: '/settings/whatsapp' },
            { name: 'Forms' },
            { name: 'Ads' },
            { name: 'Mailbox Mapping', href: '/settings/email/mailboxes' },
            { name: 'Departments', href: '/settings/team/departments' },
        ],
    },
    {
        label: 'AI & Automation',
        roles: ['SUPER_ADMIN'], // matches the actual API guard on /api/settings/ai-providers — ORG_ADMIN would 403
```
Replace with:
```ts
    {
        label: 'Organization & Channels',
        roles: ['ORG_ADMIN', 'SUPER_ADMIN'],
        items: [
            { name: 'General Info & Branding' },
            { name: 'Email Connections', href: '/settings/email' },
            { name: 'Email Sync', href: '/settings/email/sync' },
            { name: 'WhatsApp Numbers', href: '/settings/whatsapp' },
            { name: 'Forms' },
            { name: 'Ads' },
            { name: 'Mailbox Mapping', href: '/settings/email/mailboxes' },
            { name: 'Departments', href: '/settings/team/departments' },
        ],
    },
    {
        label: 'Email Integrations',
        roles: ['SUPER_ADMIN'], // matches the SUPER_ADMIN guard on /api/settings/microsoft-app-registration
        items: [
            { name: 'Microsoft 365 App Registration', href: '/settings/email/microsoft' },
        ],
    },
    {
        label: 'AI & Automation',
        roles: ['SUPER_ADMIN'], // matches the actual API guard on /api/settings/ai-providers — ORG_ADMIN would 403
```

- [ ] **Step 3: Typecheck**

Run: `npx tsc --noEmit` — expect clean.

- [ ] **Step 4: Commit**

```bash
git add "app/(dashboard)/settings/email/microsoft" "app/(dashboard)/settings/layout.tsx"
git commit -m "feat(email): add Microsoft App Registration settings page, un-stub the nav entry"
```

---

### Task 6: `lib/graph-mail-poll.ts` — Graph message → `IngestEmailParams`

**Files:**
- Create: `lib/graph-mail-poll.ts`
- Create: `lib/graph-mail-poll.test.ts`

The pure mapping function is the testable heart of this file — everything else (the actual HTTP calls, delta-link persistence) mirrors `lib/imap-poll.ts`'s shape and is verified live, same precedent as every other network-touching, `@/`-aliased file in this codebase.

- [ ] **Step 1: Write the failing test**

```ts
// lib/graph-mail-poll.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { graphMessageToIngestParams } from './graph-mail-poll.ts';

test('graphMessageToIngestParams: maps a plain-text Graph message correctly', () => {
    const message = {
        internetMessageId: '<abc123@contoso.com>',
        conversationId: 'AAQkAGI2...',
        subject: 'Camera not recording',
        from: { emailAddress: { address: 'customer@example.com', name: 'A Customer' } },
        body: { contentType: 'text', content: 'The camera stopped recording last night.' },
        receivedDateTime: '2026-08-27T10:00:00Z',
    };
    const result = graphMessageToIngestParams(message, 'support@aitsun.in');

    assert.equal(result.external_message_id, '<abc123@contoso.com>');
    assert.equal(result.external_thread_id, 'AAQkAGI2...');
    assert.equal(result.subject, 'Camera not recording');
    assert.equal(result.content, 'The camera stopped recording last night.');
    assert.equal(result.content_html, null);
    assert.equal(result.from_address, 'customer@example.com');
    assert.equal(result.from_name, 'A Customer');
    assert.equal(result.source, 'support@aitsun.in');
});

test('graphMessageToIngestParams: an HTML message maps to content_html, and content becomes the stripped text', () => {
    const message = {
        internetMessageId: '<def456@contoso.com>',
        conversationId: 'AAQkAGI3...',
        subject: 'Invoice question',
        from: { emailAddress: { address: 'billing@example.com', name: null } },
        body: { contentType: 'html', content: '<p>Where is my <b>invoice</b>?</p>' },
        receivedDateTime: '2026-08-27T11:00:00Z',
    };
    const result = graphMessageToIngestParams(message, 'info@aitsun.in');

    assert.equal(result.content_html, '<p>Where is my <b>invoice</b>?</p>');
    // stripHtml (lib/html.ts) replaces each tag with a space before
    // collapsing whitespace, so "</b>?" becomes " ?" — verified against
    // the real implementation, not guessed.
    assert.equal(result.content, 'Where is my invoice ?');
    assert.equal(result.from_name, null);
});

test('graphMessageToIngestParams: a message with no from address maps from_address/from_name to null, not throw', () => {
    const message = {
        internetMessageId: '<ghi789@contoso.com>',
        conversationId: 'AAQkAGI4...',
        subject: null,
        from: null,
        body: { contentType: 'text', content: '' },
        receivedDateTime: '2026-08-27T12:00:00Z',
    };
    const result = graphMessageToIngestParams(message, 'support@aitsun.in');

    assert.equal(result.from_address, null);
    assert.equal(result.from_name, null);
    assert.equal(result.subject, null);
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `node --test lib/graph-mail-poll.test.ts`
Expected: FAIL — module doesn't exist yet.

- [ ] **Step 3: Implement**

```ts
// lib/graph-mail-poll.ts
import { prisma } from './db.ts';
import { getGraphToken } from './graph-client.ts';
import { stripHtml } from './html.ts';
// Type-only: erased at compile time, so this doesn't pull in
// ingest-email.ts's @/ path-aliased imports (@/lib/automation,
// @/lib/notify, etc.) when this file's pure functions are loaded under
// plain `node --test` — same discipline lib/graph-client.ts (Task 3)
// already established for alias-free static imports only.
import type { IngestEmailParams } from './ingest-email.ts';

const GRAPH_BASE = 'https://graph.microsoft.com/v1.0';
const MESSAGE_SELECT = 'internetMessageId,conversationId,subject,from,body,receivedDateTime';

interface GraphMessage {
    internetMessageId: string;
    conversationId: string;
    subject: string | null;
    from: { emailAddress: { address: string | null; name: string | null } } | null;
    body: { contentType: string; content: string } | null;
    receivedDateTime: string;
}

/**
 * Pure — no network, no DB. Graph's conversationId is a native,
 * server-assigned thread identifier (unlike IMAP's References-header
 * derivation) — every message in a conversation carries the same value,
 * which is exactly the property lib/ingest-email.ts's open-ticket lookup
 * (external_thread_id) needs, so no fallback/self-reference logic is
 * required the way lib/imap-poll.ts needs for a References-less root
 * message.
 */
export function graphMessageToIngestParams(message: GraphMessage, mailboxAddress: string): IngestEmailParams {
    const isHtml = message.body?.contentType === 'html';
    return {
        external_message_id: message.internetMessageId,
        external_thread_id: message.conversationId,
        subject: message.subject,
        content: isHtml ? stripHtml(message.body?.content ?? '') : (message.body?.content ?? ''),
        content_html: isHtml ? (message.body?.content ?? null) : null,
        source: mailboxAddress,
        from_address: message.from?.emailAddress?.address ?? null,
        from_name: message.from?.emailAddress?.name ?? null,
    };
}

interface GraphConnectionForSync {
    id: string;
    tenant_id: string;
    email_address: string;
    graph_delta_link: string | null;
}

/**
 * Syncs one Graph-based shared mailbox, ingesting every new message
 * through the exact same ingestInboundEmail() every other channel uses —
 * threading, dedup, and triage are all identical regardless of source.
 * Mirrors pollConnection's per-connection error isolation: a failure here
 * only marks this one connection ERROR, never throws out to the caller.
 */
export async function pollGraphConnection(connectionId: string): Promise<{ connectionId: string; fetched: number; error?: string }> {
    const connection = await prisma.emailConnection.findUnique({ where: { id: connectionId } });
    if (!connection || connection.status !== 'CONNECTED' || connection.auth_type !== 'MS_GRAPH_APP') {
        return { connectionId, fetched: 0 };
    }

    try {
        const token = await getGraphToken(connection.tenant_id);
        const url = connection.graph_delta_link
            ?? `${GRAPH_BASE}/users/${encodeURIComponent(connection.email_address)}/mailFolders/inbox/messages/delta?$select=${MESSAGE_SELECT}`;

        let fetched = 0;
        let nextUrl: string | null = url;
        let deltaLink: string | null = null;

        while (nextUrl) {
            const response: Response = await fetch(nextUrl, { headers: { Authorization: `Bearer ${token}` } });
            if (response.status === 429) {
                // Rate-limited — don't spend the rest of this poll cycle
                // retrying immediately. Whatever was already fetched this
                // cycle is kept (ingestInboundEmail is idempotent per
                // message either way); the delta link only advances past
                // a page once it's actually processed, so nothing here is
                // silently skipped — the next 30s poll picks up exactly
                // where this one left off.
                const retryAfter = response.headers.get('Retry-After');
                throw new Error(`Graph API rate limited this request (429)${retryAfter ? `, retry after ${retryAfter}s` : ''} — will resume on the next poll cycle`);
            }
            if (!response.ok) {
                throw new Error(`Graph delta query failed: ${response.status} ${response.statusText}`);
            }
            const body = await response.json();

            for (const raw of body.value ?? []) {
                if ('@removed' in raw) continue; // a deleted message — nothing to ingest
                const params = graphMessageToIngestParams(raw as GraphMessage, connection.email_address);
                // Lazy-loaded (not a top-level import) for the same
                // reason IngestEmailParams above is type-only — this
                // call only ever happens at runtime inside a real poll,
                // never while a unit test is loading this module.
                const { ingestInboundEmail } = await import('./ingest-email.ts');
                await ingestInboundEmail(connection.tenant_id, params);
                fetched += 1;
            }

            nextUrl = body['@odata.nextLink'] ?? null;
            if (body['@odata.deltaLink']) deltaLink = body['@odata.deltaLink'];
        }

        await prisma.emailConnection.update({
            where: { id: connectionId },
            data: {
                last_synced_at: new Date(),
                last_error: null,
                ...(deltaLink ? { graph_delta_link: deltaLink } : {}),
            },
        });

        return { connectionId, fetched };
    } catch (error) {
        const message = error instanceof Error ? error.message : 'Unknown Graph poll error';
        await prisma.emailConnection.update({ where: { id: connectionId }, data: { last_error: message } }).catch(() => {});
        return { connectionId, fetched: 0, error: message };
    }
}

export async function pollAllGraphConnections(tenantId?: string): Promise<Array<{ connectionId: string; fetched: number; error?: string }>> {
    const connections: GraphConnectionForSync[] = await prisma.emailConnection.findMany({
        where: { status: 'CONNECTED', auth_type: 'MS_GRAPH_APP', ...(tenantId ? { tenant_id: tenantId } : {}) },
        select: { id: true, tenant_id: true, email_address: true, graph_delta_link: true },
    });
    const results = [];
    for (const connection of connections) {
        results.push(await pollGraphConnection(connection.id));
    }
    return results;
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `node --test lib/graph-mail-poll.test.ts`
Expected: `# pass 3`

- [ ] **Step 5: Full regression + commit**

Run: `npx tsc --noEmit` — expect clean.
Run: `find . -name "*.test.ts" -not -path "*/node_modules/*" | xargs node --test 2>&1 | tail -20` — report the running total (expect 146 + 3 = 149).

```bash
git add lib/graph-mail-poll.ts lib/graph-mail-poll.test.ts
git commit -m "feat(email): add lib/graph-mail-poll.ts, mapping Graph messages onto the existing ingestInboundEmail pipeline"
```

---

### Task 7: Wire Graph polling into the background poller

**Files:**
- Modify: `instrumentation.ts`
- Modify: `app/api/settings/email-connections/[id]/sync/route.ts`

- [ ] **Step 1: Add a second poll interval in `instrumentation.ts`**

Find the exact current file:

```ts
/**
 * Runs once when the Next.js server boots. Used here to schedule the SLA
 * escalation sweep and the real IMAP inbound sync locally (see
 * lib/automation.ts / api/emails/check-sla and lib/imap-poll.ts). In
 * production both responsibilities should move to external cron/workers
 * hitting their respective endpoints instead of in-process intervals.
 */
export async function register() {
    if (process.env.NEXT_RUNTIME !== 'nodejs') return;

    const globalForBackground = globalThis as unknown as {
        slaIntervalStarted?: boolean;
        imapPollIntervalStarted?: boolean;
    };

    if (!globalForBackground.slaIntervalStarted) {
        globalForBackground.slaIntervalStarted = true;
        const { runSlaSweep } = await import('@/lib/automation');
        const SWEEP_INTERVAL_MS = 60_000;

        setInterval(() => {
            runSlaSweep(process.env.NEXT_PUBLIC_MOCK_TENANT_ID).catch((err) => {
                console.error('SLA sweep failed:', err);
            });
        }, SWEEP_INTERVAL_MS);
    }

    if (!globalForBackground.imapPollIntervalStarted) {
        globalForBackground.imapPollIntervalStarted = true;
        const { pollAllConnections } = await import('@/lib/imap-poll');
        const POLL_INTERVAL_MS = 30_000;

        setInterval(() => {
            pollAllConnections(process.env.NEXT_PUBLIC_MOCK_TENANT_ID).catch((err) => {
                console.error('IMAP poll failed:', err);
            });
        }, POLL_INTERVAL_MS);
    }
}
```

Replace with:

```ts
/**
 * Runs once when the Next.js server boots. Used here to schedule the SLA
 * escalation sweep and the real IMAP + Microsoft Graph inbound sync
 * locally (see lib/automation.ts / api/emails/check-sla, lib/imap-poll.ts,
 * lib/graph-mail-poll.ts). In production both responsibilities should
 * move to external cron/workers hitting their respective endpoints
 * instead of in-process intervals.
 */
export async function register() {
    if (process.env.NEXT_RUNTIME !== 'nodejs') return;

    const globalForBackground = globalThis as unknown as {
        slaIntervalStarted?: boolean;
        imapPollIntervalStarted?: boolean;
        graphPollIntervalStarted?: boolean;
    };

    if (!globalForBackground.slaIntervalStarted) {
        globalForBackground.slaIntervalStarted = true;
        const { runSlaSweep } = await import('@/lib/automation');
        const SWEEP_INTERVAL_MS = 60_000;

        setInterval(() => {
            runSlaSweep(process.env.NEXT_PUBLIC_MOCK_TENANT_ID).catch((err) => {
                console.error('SLA sweep failed:', err);
            });
        }, SWEEP_INTERVAL_MS);
    }

    if (!globalForBackground.imapPollIntervalStarted) {
        globalForBackground.imapPollIntervalStarted = true;
        const { pollAllConnections } = await import('@/lib/imap-poll');
        const POLL_INTERVAL_MS = 30_000;

        setInterval(() => {
            pollAllConnections(process.env.NEXT_PUBLIC_MOCK_TENANT_ID).catch((err) => {
                console.error('IMAP poll failed:', err);
            });
        }, POLL_INTERVAL_MS);
    }

    if (!globalForBackground.graphPollIntervalStarted) {
        globalForBackground.graphPollIntervalStarted = true;
        const { pollAllGraphConnections } = await import('@/lib/graph-mail-poll');
        const GRAPH_POLL_INTERVAL_MS = 30_000;

        setInterval(() => {
            pollAllGraphConnections(process.env.NEXT_PUBLIC_MOCK_TENANT_ID).catch((err) => {
                console.error('Graph mail poll failed:', err);
            });
        }, GRAPH_POLL_INTERVAL_MS);
    }
}
```

- [ ] **Step 2: Add the same branch to the manual "Sync Now" route**

Find the exact current file:

```ts
import { pollConnection } from '@/lib/imap-poll';
import { requireOwnedConnection } from '@/lib/email-connections';
import { getSessionUser } from '@/core/auth/session';

/**
 * POST /api/settings/email-connections/:id/sync
 *
 * Triggers an immediate IMAP poll for one connection instead of waiting for
 * the background interval — mainly for verifying a connection actually
 * receives mail without a 30s wait.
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
        const result = await pollConnection(id);
        return Response.json({ data: result });
    } catch (error) {
        console.error('Manual sync error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
```

Replace with:

```ts
import { pollConnection } from '@/lib/imap-poll';
import { pollGraphConnection } from '@/lib/graph-mail-poll';
import { requireOwnedConnection } from '@/lib/email-connections';
import { getSessionUser } from '@/core/auth/session';

/**
 * POST /api/settings/email-connections/:id/sync
 *
 * Triggers an immediate poll for one connection instead of waiting for
 * the background interval — mainly for verifying a connection actually
 * receives mail without a 30s wait. Branches on auth_type since IMAP and
 * Graph connections are polled by entirely different code paths.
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
        const result = ownership.connection.auth_type === 'MS_GRAPH_APP'
            ? await pollGraphConnection(id)
            : await pollConnection(id);
        return Response.json({ data: result });
    } catch (error) {
        console.error('Manual sync error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
```

Before finalizing, verify `requireOwnedConnection`'s return shape actually includes `auth_type` on the returned `connection` object — read `lib/email-connections.ts` to confirm what fields it selects; if `auth_type` isn't already included in whatever `select`/`findFirst` it uses, add it there (a one-line addition to that file's existing field list, not a new function).

- [ ] **Step 3: Typecheck**

Run: `npx tsc --noEmit` — expect clean.

- [ ] **Step 4: Commit**

```bash
git add instrumentation.ts app/api/settings/email-connections/\[id\]/sync/route.ts lib/email-connections.ts
git commit -m "feat(email): wire Graph mail polling into the background poller and manual sync"
```

---

### Task 8: `lib/graph-mail-send.ts` — Graph sendMail wrapper

**Files:**
- Create: `lib/graph-mail-send.ts`
- Create: `lib/graph-mail-send.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// lib/graph-mail-send.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildGraphSendMailBody } from './graph-mail-send.ts';

test('buildGraphSendMailBody: maps a plain SendEmailParams into the Graph sendMail request body', () => {
    const body = buildGraphSendMailBody({
        to: 'customer@example.com',
        subject: 'Re: Camera not recording',
        text: 'We are looking into this.',
    });
    assert.deepEqual(body, {
        message: {
            subject: 'Re: Camera not recording',
            body: { contentType: 'Text', content: 'We are looking into this.' },
            toRecipients: [{ emailAddress: { address: 'customer@example.com' } }],
        },
        saveToSentItems: true,
    });
});

test('buildGraphSendMailBody: prefers html body when provided, and includes cc/bcc when set', () => {
    const body = buildGraphSendMailBody({
        to: 'customer@example.com',
        cc: 'manager@example.com',
        bcc: 'audit@example.com',
        subject: 'Re: Invoice',
        text: 'plain fallback',
        html: '<p>Here is your invoice.</p>',
    });
    assert.equal(body.message.body.contentType, 'HTML');
    assert.equal(body.message.body.content, '<p>Here is your invoice.</p>');
    assert.deepEqual(body.message.ccRecipients, [{ emailAddress: { address: 'manager@example.com' } }]);
    assert.deepEqual(body.message.bccRecipients, [{ emailAddress: { address: 'audit@example.com' } }]);
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `node --test lib/graph-mail-send.test.ts`
Expected: FAIL — module doesn't exist yet.

- [ ] **Step 3: Implement**

```ts
// lib/graph-mail-send.ts
import { prisma } from './db.ts';
import { getGraphToken } from './graph-client.ts';
import type { SendEmailParams, SendEmailResult } from './smtp-send.ts';

const GRAPH_BASE = 'https://graph.microsoft.com/v1.0';

interface GraphRecipient {
    emailAddress: { address: string };
}

interface GraphSendMailBody {
    message: {
        subject: string;
        body: { contentType: 'Text' | 'HTML'; content: string };
        toRecipients: GraphRecipient[];
        ccRecipients?: GraphRecipient[];
        bccRecipients?: GraphRecipient[];
    };
    saveToSentItems: boolean;
}

/**
 * Pure — translates the app's flat SendEmailParams into Graph's nested
 * sendMail request body. Attachments are deliberately not mapped here —
 * see this plan's explicit scope limitation on Graph attachment support.
 */
export function buildGraphSendMailBody(params: SendEmailParams): GraphSendMailBody {
    const useHtml = Boolean(params.html);
    return {
        message: {
            subject: params.subject,
            body: {
                contentType: useHtml ? 'HTML' : 'Text',
                content: useHtml ? params.html! : params.text,
            },
            toRecipients: [{ emailAddress: { address: params.to } }],
            ...(params.cc ? { ccRecipients: [{ emailAddress: { address: params.cc } }] } : {}),
            ...(params.bcc ? { bccRecipients: [{ emailAddress: { address: params.bcc } }] } : {}),
        },
        saveToSentItems: true,
    };
}

/**
 * Sends via Microsoft Graph on behalf of a Graph-connected shared
 * mailbox. Same public shape as sendViaConnectedMailbox's own internal
 * SMTP path — smtp-send.ts (Task 9) is the only caller, dispatching here
 * when connection.auth_type === 'MS_GRAPH_APP'.
 */
export async function sendViaGraphMailbox(
    tenantId: string,
    mailboxAddress: string,
    params: SendEmailParams
): Promise<SendEmailResult> {
    try {
        const token = await getGraphToken(tenantId);
        const response = await fetch(`${GRAPH_BASE}/users/${encodeURIComponent(mailboxAddress)}/sendMail`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify(buildGraphSendMailBody(params)),
        });

        if (!response.ok) {
            const message = `Graph sendMail failed: ${response.status} ${response.statusText}`;
            await prisma.emailConnection.updateMany({
                where: { tenant_id: tenantId, email_address: mailboxAddress },
                data: { last_error: message },
            }).catch(() => {});
            return { sent: false, error: message };
        }

        return { sent: true };
    } catch (error) {
        return { sent: false, error: error instanceof Error ? error.message : 'Unknown Graph send error' };
    }
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `node --test lib/graph-mail-send.test.ts`
Expected: `# pass 2`

- [ ] **Step 5: Full regression + commit**

Run: `npx tsc --noEmit` — expect clean (note: `smtp-send.ts` doesn't yet export `SendEmailResult`/`SendEmailParams` for import if it isn't already — confirm both interfaces in the current file are `export`ed; they already are, per Task's source research, so no change needed there for this step).
Run: `find . -name "*.test.ts" -not -path "*/node_modules/*" | xargs node --test 2>&1 | tail -20` — expect 149 + 2 = 151.

```bash
git add lib/graph-mail-send.ts lib/graph-mail-send.test.ts
git commit -m "feat(email): add lib/graph-mail-send.ts for sending via Microsoft Graph"
```

---

### Task 9: Dispatch by `auth_type` inside `sendViaConnectedMailbox`

**Files:**
- Modify: `lib/smtp-send.ts`

This is the one change that makes all 6 existing callers (password recovery, compose, work-item replies, AI autonomous replies, etc.) work with Graph-based mailboxes with zero changes of their own.

- [ ] **Step 1: Add the dispatch**

Find the exact current function body:

```ts
export async function sendViaConnectedMailbox(
    tenantId: string,
    params: SendEmailParams,
    purpose?: string
): Promise<SendEmailResult> {
    const connection =
        (purpose &&
            (await prisma.emailConnection.findFirst({
                where: { tenant_id: tenantId, status: 'CONNECTED', purpose },
                orderBy: { created_at: 'desc' },
            }))) ||
        (await prisma.emailConnection.findFirst({
            where: { tenant_id: tenantId, status: 'CONNECTED' },
            orderBy: { created_at: 'desc' },
        }));

    if (!connection) {
        return { sent: false, error: 'No connected mailbox — add one in Settings → Email → Connections.' };
    }

    try {
        const transporter = nodemailer.createTransport({
            host: connection.smtp_host,
            port: connection.smtp_port,
            secure: connection.smtp_port === 465,
            auth: {
                user: connection.smtp_username,
                pass: decryptSecret(connection.smtp_password_encrypted),
            },
        });

        await transporter.sendMail({
            from: connection.email_address,
            to: params.to,
            cc: params.cc || undefined,
            bcc: params.bcc || undefined,
            subject: params.subject,
            text: params.text,
            html: params.html || undefined,
            attachments: params.attachments?.map((a) => ({
                filename: a.filename,
                content: a.contentBase64,
                encoding: 'base64' as const,
                contentType: a.contentType,
            })),
        });

        return { sent: true };
    } catch (error) {
        return { sent: false, error: error instanceof Error ? error.message : 'Unknown SMTP error' };
    }
}
```

Replace with:

```ts
export async function sendViaConnectedMailbox(
    tenantId: string,
    params: SendEmailParams,
    purpose?: string
): Promise<SendEmailResult> {
    const connection =
        (purpose &&
            (await prisma.emailConnection.findFirst({
                where: { tenant_id: tenantId, status: 'CONNECTED', purpose },
                orderBy: { created_at: 'desc' },
            }))) ||
        (await prisma.emailConnection.findFirst({
            where: { tenant_id: tenantId, status: 'CONNECTED' },
            orderBy: { created_at: 'desc' },
        }));

    if (!connection) {
        return { sent: false, error: 'No connected mailbox — add one in Settings → Email → Connections.' };
    }

    // A Microsoft 365 shared mailbox has no SMTP credentials of its own —
    // dispatch to the Graph API path instead. Every caller of this
    // function keeps working unchanged; this is the one place that
    // knows which connection type it resolved to.
    if (connection.auth_type === 'MS_GRAPH_APP') {
        const { sendViaGraphMailbox } = await import('./graph-mail-send.ts');
        return sendViaGraphMailbox(tenantId, connection.email_address, params);
    }

    try {
        const transporter = nodemailer.createTransport({
            host: connection.smtp_host!,
            port: connection.smtp_port!,
            secure: connection.smtp_port === 465,
            auth: {
                user: connection.smtp_username!,
                pass: decryptSecret(connection.smtp_password_encrypted!),
            },
        });

        await transporter.sendMail({
            from: connection.email_address,
            to: params.to,
            cc: params.cc || undefined,
            bcc: params.bcc || undefined,
            subject: params.subject,
            text: params.text,
            html: params.html || undefined,
            attachments: params.attachments?.map((a) => ({
                filename: a.filename,
                content: a.contentBase64,
                encoding: 'base64' as const,
                contentType: a.contentType,
            })),
        });

        return { sent: true };
    } catch (error) {
        return { sent: false, error: error instanceof Error ? error.message : 'Unknown SMTP error' };
    }
}
```

Note the `!` non-null assertions on `smtp_host`/`smtp_port`/`smtp_username`/`smtp_password_encrypted` — these are now `String?`/`Int?` in the schema (Task 1), but this code path is only reached when `connection.auth_type !== 'MS_GRAPH_APP'`, i.e. `'IMAP_SMTP'`, which the DB layer guarantees always has these populated (enforced by the `POST`/`PATCH` validation in `app/api/settings/email-connections/route.ts`, unchanged by this plan). The assertions document that guarantee at the type level rather than adding a redundant runtime check.

The `await import('./graph-mail-send.ts')` is a dynamic import specifically so `smtp-send.ts` (used by every email-sending code path, including ones that never touch Graph) doesn't pull in `@azure/msal-node` at module-load time for tenants that have no Microsoft App Registration at all.

- [ ] **Step 2: Typecheck**

Run: `npx tsc --noEmit` — expect clean.

- [ ] **Step 3: Full regression + commit**

Run: `find . -name "*.test.ts" -not -path "*/node_modules/*" | xargs node --test 2>&1 | tail -20` — expect 151 (unchanged, no new tests this task — the dispatch itself is exercised by `graph-mail-send.test.ts`'s pure function tests already, and live verification in Task 15).

```bash
git add lib/smtp-send.ts
git commit -m "feat(email): dispatch sendViaConnectedMailbox to Graph when the resolved connection is MS_GRAPH_APP"
```

---

### Task 10: `MS_GRAPH_APP` branch in the "Add Connection" API

**Files:**
- Modify: `app/api/settings/email-connections/route.ts`

- [ ] **Step 1: Branch the `POST` handler**

Find the exact current file:

```ts
import { prisma } from '@/lib/db';
import { encryptSecret } from '@/lib/crypto';
import { testImapConnection } from '@/lib/imap-test';
import { getSessionUser } from '@/core/auth/session';

// Never include these in any API response.
const SELECT_SAFE_FIELDS = {
    id: true,
    email_address: true,
    display_name: true,
    status: true,
    purpose: true,
    last_error: true,
    last_synced_at: true,
    imap_host: true,
    imap_port: true,
    created_at: true,
} as const;

const VALID_PURPOSES = new Set(['RECOVERY', 'SUPPORT', 'SALES', 'GENERAL']);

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
 * Real, database-backed connections — no demo data. Currently only
 * IMAP/SMTP connections can exist (Google/Microsoft OAuth aren't wired up).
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
 * Tests the connection first — refuses to save credentials that don't
 * actually work. Passwords are encrypted before they ever touch the
 * database; the raw values are never stored or returned.
 */
export async function POST(request: Request) {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser || !sessionUser.tenant_id) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const tenantId = sessionUser.tenant_id;

        const body = await request.json();
        const {
            email_address,
            display_name,
            purpose,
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

        if (!email_address || !imap_host || !imap_port || !imap_username || !imap_password) {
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

        const normalizedPurpose = normalizePurpose(purpose);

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
```

Replace with:

```ts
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
```

- [ ] **Step 2: Typecheck**

Run: `npx tsc --noEmit` — expect clean.

- [ ] **Step 3: Commit**

```bash
git add app/api/settings/email-connections/route.ts
git commit -m "feat(email): add MS_GRAPH_APP branch to the Add Connection API"
```

---

### Task 11: Real "Microsoft (Shared Mailbox)" tab in the Add Connection UI

**Files:**
- Modify: `app/(dashboard)/settings/email/new/page.tsx`

- [ ] **Step 1: Replace the stubbed Microsoft tab with a real, functional one**

Find:
```tsx
type Provider = 'GOOGLE' | 'MICROSOFT' | 'IMAP_SMTP';

const PROVIDERS: { key: Provider; label: string }[] = [
    { key: 'GOOGLE', label: 'Google Workspace / Gmail' },
    { key: 'MICROSOFT', label: 'Microsoft 365 / Outlook' },
    { key: 'IMAP_SMTP', label: 'IMAP / SMTP' },
];

function NotConfiguredNotice() {
    return (
        <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-500 text-xs">
            <AlertCircle size={14} />
            Not implemented yet — Google/Microsoft OAuth needs a cloud app registration before this can connect.
        </div>
    );
}

type Purpose = 'GENERAL' | 'RECOVERY' | 'SUPPORT' | 'SALES';

const PURPOSES: { key: Purpose; label: string; hint: string }[] = [
    { key: 'GENERAL', label: 'General', hint: 'Default mailbox — used whenever no task-specific mailbox is set' },
    { key: 'RECOVERY', label: 'Recovery & Security', hint: 'Password resets and account verification codes send from here' },
    { key: 'SUPPORT', label: 'Support', hint: 'Customer support conversations send from here' },
    { key: 'SALES', label: 'Sales', hint: 'Sales and lead conversations send from here' },
];
```

Replace with:
```tsx
type Provider = 'GOOGLE' | 'MICROSOFT' | 'IMAP_SMTP';

const PROVIDERS: { key: Provider; label: string }[] = [
    { key: 'GOOGLE', label: 'Google Workspace / Gmail' },
    { key: 'MICROSOFT', label: 'Microsoft 365 / Outlook' },
    { key: 'IMAP_SMTP', label: 'IMAP / SMTP' },
];

function NotConfiguredNotice() {
    return (
        <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-500 text-xs">
            <AlertCircle size={14} />
            Not implemented yet — Google OAuth needs a cloud app registration before this can connect.
        </div>
    );
}

type Purpose = 'GENERAL' | 'RECOVERY' | 'SUPPORT' | 'SALES' | 'INFO';

const PURPOSES: { key: Purpose; label: string; hint: string }[] = [
    { key: 'GENERAL', label: 'General', hint: 'Default mailbox — used whenever no task-specific mailbox is set' },
    { key: 'RECOVERY', label: 'Recovery & Security', hint: 'Password resets and account verification codes send from here' },
    { key: 'SUPPORT', label: 'Support', hint: 'Customer support conversations send from here' },
    { key: 'INFO', label: 'Info', hint: 'General information inquiries send from here' },
    { key: 'SALES', label: 'Sales', hint: 'Sales and lead conversations send from here' },
];
```

- [ ] **Step 2: Add state + a save handler for the Microsoft shared-mailbox form**

Find:
```tsx
export default function AddEmailConnectionPage() {
    const [provider, setProvider] = useState<Provider>('IMAP_SMTP');
    const [form, setForm] = useState<ImapForm>(INITIAL_FORM);
    const [testing, setTesting] = useState(false);
    const [saving, setSaving] = useState(false);
    const [testResult, setTestResult] = useState<{ success: boolean; message: string } | null>(null);
    const { showToast } = useToast();
    const router = useRouter();

    const notConnected = () =>
        showToast('Not connected — Google/Microsoft OAuth is not set up yet.', 'error');
```

Replace with:
```tsx
export default function AddEmailConnectionPage() {
    const [provider, setProvider] = useState<Provider>('IMAP_SMTP');
    const [form, setForm] = useState<ImapForm>(INITIAL_FORM);
    const [testing, setTesting] = useState(false);
    const [saving, setSaving] = useState(false);
    const [testResult, setTestResult] = useState<{ success: boolean; message: string } | null>(null);
    const [msEmailAddress, setMsEmailAddress] = useState('');
    const [msDisplayName, setMsDisplayName] = useState('');
    const [msPurpose, setMsPurpose] = useState<Purpose>('GENERAL');
    const [msSaving, setMsSaving] = useState(false);
    const { showToast } = useToast();
    const router = useRouter();

    const notConnected = () =>
        showToast('Not connected — Google OAuth is not set up yet.', 'error');

    const handleMsSave = async () => {
        setMsSaving(true);
        try {
            const res = await fetch('/api/settings/email-connections', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    auth_type: 'MS_GRAPH_APP',
                    email_address: msEmailAddress,
                    display_name: msDisplayName || undefined,
                    purpose: msPurpose,
                }),
            });
            const data = await res.json();
            if (!res.ok) {
                showToast(data.error || 'Failed to connect shared mailbox', 'error');
                return;
            }
            showToast('Shared mailbox connected.', 'success');
            router.push('/settings/email');
        } catch {
            showToast('Network error while saving.', 'error');
        } finally {
            setMsSaving(false);
        }
    };
```

- [ ] **Step 3: Replace the Microsoft tab's rendered content**

Find:
```tsx
                {provider === 'MICROSOFT' && (
                    <div className="flex flex-col gap-4 items-start">
                        <p className="text-sm text-zinc-400">
                            Sign in with a Microsoft 365 account to connect its mailbox.
                        </p>
                        <NotConfiguredNotice />
                        <button
                            onClick={notConnected}
                            className="px-4 py-2 rounded-xl bg-zinc-50 text-zinc-950 font-bold text-sm hover:bg-zinc-200 transition-colors"
                        >
                            Connect with Microsoft
                        </button>
                    </div>
                )}
```

Replace with:
```tsx
                {provider === 'MICROSOFT' && (
                    <div className="flex flex-col gap-5">
                        <p className="text-sm text-zinc-400">
                            Connect a Microsoft 365 shared mailbox (e.g. support@yourcompany.com) —
                            no password needed, this uses your organization&apos;s{' '}
                            <a href="/settings/email/microsoft" className="text-emerald-400 hover:underline">
                                Microsoft App Registration
                            </a>.
                        </p>

                        <Field label="Mailbox email address" placeholder="support@aitsun.in" type="email" value={msEmailAddress} onChange={(e) => setMsEmailAddress(e.target.value)} required />
                        <Field label="Display name (optional)" placeholder="Support" value={msDisplayName} onChange={(e) => setMsDisplayName(e.target.value)} />

                        <div className="flex flex-col gap-3">
                            <span className="text-xs font-bold uppercase tracking-widest text-zinc-500">Sends as</span>
                            <div className="grid grid-cols-2 gap-2">
                                {PURPOSES.map((p) => (
                                    <button
                                        key={p.key}
                                        type="button"
                                        onClick={() => setMsPurpose(p.key)}
                                        className={cn(
                                            'flex flex-col items-start gap-0.5 text-left px-3 py-2.5 rounded-xl border transition-colors',
                                            msPurpose === p.key
                                                ? 'border-emerald-500/40 bg-emerald-500/5'
                                                : 'border-zinc-800 hover:border-zinc-700'
                                        )}
                                    >
                                        <span className={cn('text-sm font-medium', msPurpose === p.key ? 'text-emerald-400' : 'text-zinc-200')}>
                                            {p.label}
                                        </span>
                                        <span className="text-xs text-zinc-500">{p.hint}</span>
                                    </button>
                                ))}
                            </div>
                        </div>

                        <button
                            onClick={handleMsSave}
                            disabled={msSaving || !msEmailAddress}
                            className="self-start px-4 py-2 rounded-xl bg-zinc-50 text-zinc-950 font-bold text-sm hover:bg-zinc-200 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                            {msSaving ? 'Connecting…' : 'Connect Shared Mailbox'}
                        </button>
                        <p className="text-xs text-zinc-600">
                            This is refused if your organization hasn&apos;t configured a working
                            Microsoft App Registration yet.
                        </p>
                    </div>
                )}
```

Also update the `ImapForm` interface's `purpose` field type from `Purpose` — it already references the shared `Purpose` type, so widening `Purpose` to include `'INFO'` (Step 1) automatically makes the IMAP tab's purpose picker offer Info too, with no separate change needed there.

- [ ] **Step 4: Typecheck**

Run: `npx tsc --noEmit` — expect clean.

- [ ] **Step 5: Commit**

```bash
git add "app/(dashboard)/settings/email/new/page.tsx"
git commit -m "feat(email): replace the stubbed Microsoft tab with a real shared-mailbox connect flow"
```

---

### Task 12: Add `INFO` everywhere `purpose` is displayed

**Files:**
- Modify: `app/(dashboard)/settings/email/page.tsx`
- Modify: `app/(dashboard)/settings/email/[id]/edit/page.tsx`

Task 10 and Task 11 already added `'INFO'` to the two places that create/validate a purpose (`VALID_PURPOSES` in the API route, and the `Purpose` type + `PURPOSES` array in the Add Connection page). This task covers the two remaining **display** surfaces so an Info-purposed connection renders correctly instead of falling back to showing the raw string `"INFO"`.

- [ ] **Step 1: `app/(dashboard)/settings/email/page.tsx`**

Find:
```tsx
const KNOWN_PURPOSES = ['GENERAL', 'RECOVERY', 'SUPPORT', 'SALES'] as const;
const PURPOSE_LABEL: Record<string, string> = {
    GENERAL: 'General',
    RECOVERY: 'Recovery & Security',
    SUPPORT: 'Support',
    SALES: 'Sales',
};
```

Replace with:
```tsx
const KNOWN_PURPOSES = ['GENERAL', 'RECOVERY', 'SUPPORT', 'INFO', 'SALES'] as const;
const PURPOSE_LABEL: Record<string, string> = {
    GENERAL: 'General',
    RECOVERY: 'Recovery & Security',
    SUPPORT: 'Support',
    INFO: 'Info',
    SALES: 'Sales',
};
```

- [ ] **Step 2: `app/(dashboard)/settings/email/[id]/edit/page.tsx`**

Read the file first to confirm its `Purpose` type declaration and `PURPOSES` array match `app/(dashboard)/settings/email/new/page.tsx`'s pre-Task-12 shape exactly (confirmed by prior research: line 10 is exactly `type Purpose = 'GENERAL' | 'RECOVERY' | 'SUPPORT' | 'SALES';`, and line 13 begins a `PURPOSES` array with the same 4 entries and hints as the Add Connection page had before Task 11). Apply the identical widening:

Find:
```ts
type Purpose = 'GENERAL' | 'RECOVERY' | 'SUPPORT' | 'SALES';
```
Replace with:
```ts
type Purpose = 'GENERAL' | 'RECOVERY' | 'SUPPORT' | 'SALES' | 'INFO';
```

Then find the `PURPOSES` array (mirrors `new/page.tsx`'s pre-Task-11 array — same 4 entries, same hint text, same order) and add an `INFO` entry in the same relative position Task 11 used (`SUPPORT`, then `INFO`, then `SALES`):

```ts
    { key: 'INFO', label: 'Info', hint: 'General information inquiries send from here' },
```

If the file's actual current array differs from this assumption in wording or order, match its own existing style for the new entry rather than forcing the exact text above — the requirement is that `'INFO'` becomes a selectable purpose with a label and hint consistent with the file's own existing entries, not that the wording matches byte-for-byte.

- [ ] **Step 3: Typecheck**

Run: `npx tsc --noEmit` — expect clean.

- [ ] **Step 4: Commit**

```bash
git add "app/(dashboard)/settings/email/page.tsx" "app/(dashboard)/settings/email/[id]/edit/page.tsx"
git commit -m "feat(email): display INFO purpose consistently across email connection settings pages"
```

---

### Task 13: Add `INFO` to ticket `category`

**Files:**
- Modify: `lib/tickets/ticket-code.ts`
- Modify: `types/work-item.ts`

- [ ] **Step 1: `lib/tickets/ticket-code.ts`**

Find the exact current file:

```ts
export type TicketCategory = 'SALES' | 'LEAD' | 'SUPPORT' | 'COMPLAINT';

export const TICKET_CATEGORIES: TicketCategory[] = ['SALES', 'LEAD', 'SUPPORT', 'COMPLAINT'];

const CATEGORY_CODE: Record<TicketCategory, string> = {
    SALES: 'SALES',
    LEAD: 'LEAD',
    SUPPORT: 'SUPP',
    COMPLAINT: 'COMP',
};

const HASH_WIDTH = 4;

export function isTicketCategory(value: string | null | undefined): value is TicketCategory {
    return value === 'SALES' || value === 'LEAD' || value === 'SUPPORT' || value === 'COMPLAINT';
}
```

Replace with:

```ts
export type TicketCategory = 'SALES' | 'LEAD' | 'SUPPORT' | 'COMPLAINT' | 'INFO';

export const TICKET_CATEGORIES: TicketCategory[] = ['SALES', 'LEAD', 'SUPPORT', 'COMPLAINT', 'INFO'];

const CATEGORY_CODE: Record<TicketCategory, string> = {
    SALES: 'SALES',
    LEAD: 'LEAD',
    SUPPORT: 'SUPP',
    COMPLAINT: 'COMP',
    INFO: 'INFO',
};

const HASH_WIDTH = 4;

export function isTicketCategory(value: string | null | undefined): value is TicketCategory {
    return value === 'SALES' || value === 'LEAD' || value === 'SUPPORT' || value === 'COMPLAINT' || value === 'INFO';
}
```

- [ ] **Step 2: `types/work-item.ts`**

Find:
```ts
export interface WorkItemSummary {
    id: string;
    ticketNumber: number | null;
    category: 'SALES' | 'LEAD' | 'SUPPORT' | 'COMPLAINT' | null;
```

Replace with:
```ts
export interface WorkItemSummary {
    id: string;
    ticketNumber: number | null;
    category: 'SALES' | 'LEAD' | 'SUPPORT' | 'COMPLAINT' | 'INFO' | null;
```

Note: `WorkItemType` in this same file (`'LEAD' | 'SUPPORT' | 'COMPLAINT'`) is a *different*, derived field (computed by `inferType()` in `lib/work-item-adapter.ts`, not the raw `category`) and is deliberately left unchanged — an Info ticket's derived `type` still falls through `inferType()`'s existing logic to `SUPPORT` (its current default for anything that isn't Sales or complaint-shaped), which is a reasonable existing behavior this plan doesn't need to alter. Only the raw `category` field (settable via the existing `POST/DELETE /api/work-items/:id/category` route, unaffected by this plan) gains `INFO`.

- [ ] **Step 3: Typecheck**

Run: `npx tsc --noEmit` — expect clean.

- [ ] **Step 4: Commit**

```bash
git add lib/tickets/ticket-code.ts types/work-item.ts
git commit -m "feat(email): add INFO as a valid ticket category"
```

---

### Task 14: Create the "Info" Department

**Files:** none — data-only, no code changes.

Building full Department create/edit UI is explicitly out of scope for this plan (the current `app/(dashboard)/settings/team/departments/page.tsx` is a bare `ComingSoon` stub, and `/api/departments` is GET-only — confirmed by direct inspection, no create path exists anywhere except a one-time dev-seed script). Building that UI is a separate, unrelated feature. Creating the one "Info" department this rollout needs is a one-off data operation, exactly like `prisma/seed.js`'s existing hardcoded department list.

- [ ] **Step 1: Create the department via a one-off script**

Run (adjust `dev-tenant-id` to the actual target tenant id if different):

```bash
cd "/Users/rohanraj/AITSUN/centralized system /.worktrees/ms-graph-shared-mailbox" && node --input-type=module -e "
import { prisma } from './lib/db.ts';
const existing = await prisma.department.findFirst({ where: { tenant_id: 'dev-tenant-id', name: 'Info' } });
if (existing) {
  console.log('Info department already exists:', existing.id);
} else {
  const dept = await prisma.department.create({ data: { tenant_id: 'dev-tenant-id', name: 'Info' } });
  console.log('Created Info department:', dept.id);
}
await prisma.\$disconnect();
"
```

- [ ] **Step 2: Verify**

Run:
```bash
node --input-type=module -e "
import { prisma } from './lib/db.ts';
const depts = await prisma.department.findMany({ where: { tenant_id: 'dev-tenant-id' } });
console.log(depts.map(d => d.name));
await prisma.\$disconnect();
"
```
Expected: the list includes `'Info'` alongside whatever departments already existed.

No commit for this task — it's a data change against the dev database, not a code change. When this plan is applied against Aitsun's real tenant, this same script (with the real tenant id) is the operational step someone runs once, documented here so it isn't forgotten.

---

### Task 15: End-to-end verification

**Files:** none — verification only.

- [ ] **Step 1: Full test suite**

Run: `find . -name "*.test.ts" -not -path "*/node_modules/*" | xargs node --test 2>&1 | tail -30`
Expected: 151 passing (146 baseline + 6 new: `graph-client.test.ts` ×1, `graph-mail-poll.test.ts` ×3, `graph-mail-send.test.ts` ×2), 0 failing.

- [ ] **Step 2: Typecheck and lint**

Run: `npx tsc --noEmit` — expected clean.
Run: `npx eslint lib/graph-client.ts lib/graph-mail-poll.ts lib/graph-mail-send.ts lib/smtp-send.ts instrumentation.ts app/api/settings/microsoft-app-registration app/api/settings/email-connections "app/(dashboard)/settings/email" lib/tickets/ticket-code.ts types/work-item.ts` — expected clean.

- [ ] **Step 3: Migration sanity check**

Run: `npx prisma migrate status` — expected up to date, no pending migrations.
Run: `npx prisma migrate diff --from-migrations prisma/migrations --to-schema prisma/schema.prisma --exit-code` — expected "No difference detected".

- [ ] **Step 4: Manual verification against a real (or sandbox) Azure AD app registration**

This is the one part of this plan that cannot be verified without a real Azure AD app registration existing — the pure-function tests (Tasks 3, 6, 8) cover all the mapping logic in isolation, but MSAL token acquisition and live Graph HTTP calls need a real tenant, exactly like the Groq integration earlier needed a real API key.

With a real (or Microsoft 365 developer sandbox) Azure AD app registration granted `Mail.Read`/`Mail.Send` application permissions with admin consent:

1. Start the dev server, log in as SUPER_ADMIN, go to Settings → Microsoft 365 App Registration, enter the real Azure Tenant ID / Client ID / Client Secret, save, click Test Connection — confirm it flips to VERIFIED.
2. Go to Settings → Email Connections → Add Connection → Microsoft tab, enter a real shared mailbox address that exists in that tenant, pick a purpose, connect — confirm it saves with `status: CONNECTED`.
3. Send a real email to that shared mailbox from an external address. Wait up to 30s (or trigger the manual "Sync Now" button once it exists in the connection list UI — note: this plan did not add a Graph-aware "Sync Now" button to the connections list page itself, only the underlying API route in Task 7; if the UI's Sync button isn't already wired to call that route for any connection type, wire it before this verification step, or just wait for the 30s background poll).
4. Confirm a new `EmailEvent`/ticket appears, correctly threaded (reply the same way and confirm it appends rather than duplicating, exactly like the IMAP threading fix earlier this session).
5. Trigger an outbound reply (via the existing compose/work-item-reply UI) and confirm it actually arrives at the real external test address, sent from the shared mailbox's address.

- [ ] **Step 5: Report results**

No commit for this task — verification only.
