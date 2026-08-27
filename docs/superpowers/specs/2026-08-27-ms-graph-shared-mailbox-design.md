# Microsoft 365 Shared Mailbox Connectivity — Design

## 1. Problem

Aitsun (the pilot client) runs `support@aitsun.in`, `info@aitsun.in`, and a sales mailbox on Microsoft 365 as **shared mailboxes** — mailboxes with no license and no login credential of their own. Everyone with permission sees the same inbox. The chairman's rollout plan is: connect Support and Info first, add Sales later once Support/Info prove out.

The current `EmailConnection` model is hard-wired to one shape: a plain IMAP host/port/username/password quintuple, mirrored for SMTP (`prisma/schema.prisma`, `lib/imap-poll.ts`, `lib/smtp-send.ts`). A shared mailbox has no such credential, so it cannot be represented today — not partially, not by workaround. The "Connect with Microsoft" button in Settings → Email Connections is an unimplemented UI stub (`app/(dashboard)/settings/email/new/page.tsx`); it toasts "not set up yet" and does nothing.

This spec covers only the connectivity layer: getting Aitsun's shared mailboxes into the system as a real, syncing, sendable `EmailConnection`. It does **not** cover the phased AI-autonomy rollout (which departments/categories get autonomous replies first) — that's a separate, much smaller spec that depends on this one being done, not the other way around.

## 2. Chosen approach: app-only Microsoft Graph API access

Microsoft offers two ways to reach a shared mailbox programmatically:

- **App-only (chosen)**: an Azure AD app registration is granted tenant-wide application permissions (`Mail.Read`, `Mail.Send` as application permissions, admin-consented once). No human user is in the auth loop at request time — the app calls Graph directly for any mailbox in the tenant, shared or not.
- **Delegated** (rejected for this spec): a real licensed employee logs in via OAuth once, and that employee must already hold "Full Access" + "Send As" delegate rights on the shared mailboxes. Mail flow is then tied to that one employee's account staying active and re-authenticated — a fragile dependency for something meant to run unattended.

App-only was selected because it has no single-employee dependency and is the standard pattern for this kind of integration. The trade-off: it requires an Aitsun Azure AD **admin** to register an app and grant admin consent — a real, one-time action outside this codebase, on Aitsun's side. Nothing here can substitute for that; the design below assumes it has happened.

## 3. Architecture

```
Azure AD (Aitsun tenant)
   │  app-only client-credentials grant (tenant_id + client_id + client_secret)
   ▼
lib/graph-client.ts  — MSAL token acquisition + caching
   │
   ├──▶ lib/graph-mail-poll.ts  ──▶ Graph delta query ──▶ ingestInboundEmail()  (existing, unchanged)
   │        (mirrors lib/imap-poll.ts's role)                     │
   │                                                                ▼
   │                                                  EmailEvent / EmailMessage / triage
   │                                                  (existing pipeline, entirely unchanged)
   │
   └──▶ lib/graph-mail-send.ts  ──▶ Graph /sendMail
            (mirrors lib/smtp-send.ts's role)
```

The critical design property: **`ingestInboundEmail` and everything downstream of it (threading, triage, autonomy policy, grounding) never changes.** A Graph-sourced message gets mapped into the exact same `IngestEmailParams` shape an IMAP-sourced message already produces. Ticket creation, reply threading (the fix just shipped), classification, and autonomous replies all work identically regardless of which connection type produced the message. This is additive infrastructure, not a rework of anything that exists.

## 4. Data model changes

### 4.1 New model: `MicrosoftAppRegistration`

One row per tenant — the Azure AD app credentials, entered once by a SUPER_ADMIN, shared across every shared-mailbox connection for that tenant (not re-entered per mailbox).

```prisma
model MicrosoftAppRegistration {
  id                      String   @id @default(uuid())
  tenant_id               String   @unique
  azure_tenant_id         String
  client_id               String
  client_secret_encrypted String
  status                  String   @default("PENDING") // PENDING | VERIFIED | ERROR
  last_error              String?
  last_verified_at        DateTime?
  created_at              DateTime @default(now())
  updated_at              DateTime @updatedAt

  tenant Tenant @relation(fields: [tenant_id], references: [id], onDelete: Cascade)

  @@map("microsoft_app_registrations")
}
```

`client_secret_encrypted` uses the exact same `encryptSecret`/`decryptSecret` (`lib/crypto.ts`, AES-256-GCM) already used for IMAP/SMTP passwords — no new crypto path.

### 4.2 `EmailConnection` changes

```prisma
model EmailConnection {
  // ...existing fields unchanged...

  auth_type String @default("IMAP_SMTP") // IMAP_SMTP | MS_GRAPH_APP

  // Existing IMAP/SMTP fields become optional — required for IMAP_SMTP,
  // unused (null) for MS_GRAPH_APP:
  imap_host                String?
  imap_port                Int?
  imap_encryption          String?
  imap_username            String?
  imap_password_encrypted  String?
  smtp_host                String?
  smtp_port                Int?
  smtp_encryption          String?
  smtp_username            String?
  smtp_password_encrypted  String?

  // MS_GRAPH_APP only — Graph delta-query continuation token, the
  // Graph-native equivalent of last_synced_uid. Null until the first
  // successful sync produces one.
  graph_delta_link String?
}
```

`email_address` (already exists) doubles as the shared mailbox's address for `MS_GRAPH_APP` connections (e.g. `support@aitsun.in`) — no new field needed there. `purpose` (already exists: `GENERAL | RECOVERY | SUPPORT | SALES`) gains `INFO` as a valid value (see §6).

Making the IMAP/SMTP columns nullable is a backward-compatible migration — every existing `IMAP_SMTP` row already has them populated; only new `MS_GRAPH_APP` rows will have them null.

## 5. New library code

- **`lib/graph-client.ts`** — wraps `@azure/msal-node`'s `ConfidentialClientApplication` client-credentials flow. Given a tenant's `MicrosoftAppRegistration`, acquires and caches an app-only access token (Graph tokens are short-lived, ~1hr; MSAL's own cache handles refresh transparently — this module just exposes `getGraphToken(tenantId): Promise<string>`).
- **`lib/graph-mail-poll.ts`** — the Graph analogue of `imap-poll.ts`. For each `MS_GRAPH_APP` connection, calls Graph's delta query (`GET /users/{mailbox}/mailFolders/inbox/messages/delta`, using the stored `graph_delta_link` to resume, or a fresh delta query on first sync) and maps each new message into `IngestEmailParams` (Graph's `internetMessageId` → `external_message_id`, Graph's `conversationId` → `external_thread_id`, `subject`/`body`/`from` map directly), then calls the existing `ingestInboundEmail()` unchanged. Persists the new delta link back onto the connection when the poll completes.
- **`lib/graph-mail-send.ts`** — the Graph analogue of `smtp-send.ts`. Exposes a function taking the exact same `SendEmailParams` (`{ to, cc?, bcc?, subject, text, html?, attachments? }`) that `sendViaConnectedMailbox` already accepts as its public signature — internally it translates that flat shape into Graph's nested `POST /users/{mailbox}/sendMail` body (`{ message: { toRecipients: [{ emailAddress: { address } }], subject, body: {...} } }`), a wire-format detail entirely contained inside this one file. Because the public signature matches, `run-triage-for-event.ts`'s call site needs zero changes — it just routes to this function instead of `smtp-send.ts` when `connection.auth_type === 'MS_GRAPH_APP'`.
- **Background poller (`instrumentation.ts` or wherever `pollAllConnections` is invoked)** branches on `auth_type`: `IMAP_SMTP` connections keep polling via `imap-poll.ts`; `MS_GRAPH_APP` connections poll via `graph-mail-poll.ts`. Same interval, same per-connection isolation (one connection's failure doesn't block others) already established.

**New dependency:** `@azure/msal-node` (official Microsoft library for the client-credentials grant). No Graph SDK needed — plain `fetch` against Graph's REST API is enough, matching this codebase's existing "plain fetch, no vendor SDK" convention for the AI providers.

## 6. Settings UI

- **New page: Settings → Organization & Channels → "Microsoft 365 App Registration"** (SUPER_ADMIN only, mirrors the AI Provider settings page's existing pattern). One form: Azure Tenant ID, Client ID, Client Secret. A "Test Connection" button acquires a token and calls a lightweight Graph endpoint (`GET /organization`) to confirm the credentials actually work before saving, mirroring the AI Provider page's own "Test" button.
- **"Add Connection" flow gains a real "Microsoft (Shared Mailbox)" option** once an app registration exists for the tenant: the admin enters only the mailbox's email address (e.g. `support@aitsun.in`) and picks a purpose (`SUPPORT | INFO | SALES | GENERAL`) — no OAuth redirect, no credentials, because the tenant-level app registration already covers it. If no app registration exists yet, this option is disabled with a message pointing at the App Registration page.
- **`purpose` gains `INFO`** as a valid value everywhere the existing `GENERAL | RECOVERY | SUPPORT | SALES` set is validated/rendered.
- **New `Department`: "Info"** — parallel to the existing Support/Sales departments, so Info tickets route, get assigned, and get their own SLA/queue exactly like Support does today. `category` (the `EmailEvent` field already used for `SALES | LEAD | SUPPORT | COMPLAINT`) gains `INFO` as a valid value too, for the same reason Support tickets are tagged `SUPPORT`.

## 7. Error handling

- Token acquisition failure (bad/revoked client secret, admin consent withdrawn) → the `MicrosoftAppRegistration` status flips to `ERROR` with `last_error` set; every `MS_GRAPH_APP` connection for that tenant shows its own `ERROR` status pointing back at the App Registration page, mirroring how a bad IMAP password surfaces today.
- Graph API rate limiting (`429`) → respect the `Retry-After` header, skip that connection this cycle, retry next poll — same per-connection isolation `pollConnection` already guarantees for IMAP.
- A shared mailbox address that doesn't exist / app lacks permission for it → surfaces as a normal per-connection `ERROR`, not a tenant-wide failure.

## 8. Testing

- **Pure and unit-testable**: the Graph-message → `IngestEmailParams` mapping function, and the delta-link cursor bookkeeping logic — both extracted as pure functions, tested with `node --test` the same way the AI capability services are.
- **MSAL token acquisition and live Graph HTTP calls**: not unit-testable in this codebase (same constraint already established for `imap-poll.ts`/`smtp-send.ts` — network + `@/`-aliased code has no `node --test` path here). Verified live against a real Aitsun Azure app registration once one exists, the same way the Groq integration was verified live earlier.

## 9. Explicit non-goals (this spec)

- **No real-time webhook subscriptions.** Graph supports push notifications for new mail; this spec deliberately stays polling-only, matching the existing IMAP pattern, to avoid the added complexity of a public HTTPS endpoint and subscription-renewal handling for a v1. Can be added later without touching the ingestion pipeline at all.
- **No delegated-OAuth path.** Only app-only access is built. If a future customer's IT policy refuses to grant application permissions and delegated access becomes the only option, that's new work, not an extension of this.
- **No phased AI-autonomy rollout logic** (which departments get autonomous replies first). Separate spec, comes after this one.
- **No changes to `ingestInboundEmail`, threading, triage, or autonomy policy.** All untouched by design (§3).
