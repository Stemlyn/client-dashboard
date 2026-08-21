# Platform Admin: Tenant Management — Design

**Status:** Approved for implementation

## 1. Goal

`SUPER_ADMIN` (the platform operator — Stemlyn's own team, not a client) currently has no way to create client organizations, suspend one, or control which real, working features a given client has access to. The role exists and is enforced on one route (AI provider config, from the auth-unification-rbac-foundation work), but there's no actual platform-operator control panel anywhere in the app. This builds that control panel: create a tenant (with its first user, so it isn't created dead-on-arrival), suspend/reactivate one, and toggle the three features that actually do something today.

## 2. Scope boundary — why this isn't a bigger "feature flags" system

Stemlyn's real product roadmap (per the founder's own service-tier document) describes four layers of capability — an audit deliverable, then increasingly automated continuity/escalation infrastructure. Only a fraction of that exists as software right now: email/WhatsApp connections and an AI provider abstraction with no caller yet. SLA tracking, escalation, follow-up cadence enforcement, and founder dashboards are all still unbuilt (confirmed earlier in this project's own gap analysis). A feature-toggle system that lists modules which don't functionally exist would repeat a "looks real, does nothing" pattern already caught and removed twice elsewhere in this codebase (fabricated dashboard KPIs, unbadged stub nav items).

This build deliberately toggles only what's real: **email connections, WhatsApp connections, AI provider config** — each an actual, working, already-built subsystem. The founder's 4-layer service model (`LAYER_1`–`LAYER_4`) is stored as a label on the tenant record for the operator's own sales/account tracking, with no enforcement behavior — honest about what it is: a tag, not a gate. Wiring real capability-gating per layer is future work, done as each layer's underlying subsystem actually gets built.

## 3. Data model

```prisma
model Tenant {
  id                 String   @id @default(uuid())
  name               String
  status             String   @default("ACTIVE") // 'ACTIVE' | 'SUSPENDED'
  service_tier       String?  // 'LAYER_1' | 'LAYER_2' | 'LAYER_3' | 'LAYER_4' — label only, no enforcement (see §2)
  email_enabled      Boolean  @default(true)
  whatsapp_enabled   Boolean  @default(true)
  ai_enabled         Boolean  @default(true)
  created_at         DateTime @default(now())
  next_ticket_number Int      @default(1001)

  // ...existing relations (departments, users, email_events, email_connections,
  // whatsapp_connections, notifications, work_item_activities, ai_provider_configs)
  // unchanged.

  @@map("tenants")
}
```

Four new columns, all with defaults, purely additive — no existing column changes, no relation changes. `status` and `service_tier` are plain `String`s (not a Prisma enum), matching this schema's existing convention for `User.role` and `AiProviderConfig.provider_name` — allowed values documented in a comment, validated at the API layer, not enforced by the database. `email_enabled`/`whatsapp_enabled`/`ai_enabled` default to `true`, matching the decision that new clients get full access immediately and features are turned off only when needed (downgrade, trial limits).

## 4. Where this lives in the app

A new top-level area, `/platform`, separate from the existing `/settings` (which is scoped to "your own org's settings" — mixing cross-tenant platform administration into that nav would be confusing, and the existing settings layout has no notion of "no tenant context"). `/platform` is gated at the layout level: any request from a non-`SUPER_ADMIN` session redirects to `/dashboard`. For this pass, `/platform` has exactly one page: `/platform/tenants` (list + create + edit). A minimal left nav with a single "Tenants" entry is enough — no need to build out a fuller platform-nav shell for a one-page area.

## 5. API surface

All three routes live under `app/api/platform/tenants/` and all three call `requireRole(sessionUser.role, ['SUPER_ADMIN'])` immediately after resolving the session — a non-`SUPER_ADMIN` caller gets `403`, matching the exact guard pattern already established for AI provider config.

```typescript
GET  /api/platform/tenants
// Lists every tenant on the platform — no tenant_id filter, this is the one
// place in the app that's intentionally cross-tenant. Returns id, name,
// status, service_tier, the three feature flags, created_at, and a user
// count per tenant (small aggregate query, for the list view).

POST /api/platform/tenants
// Body: { name, service_tier?, first_user: { email, full_name } }
// Creates the Tenant and its first User in one transaction — role hardcoded
// to ORG_ADMIN (a platform-created tenant's first user is that org's admin,
// not another SUPER_ADMIN — SUPER_ADMIN accounts aren't created through
// tenant provisioning, same reasoning already applied to the regular
// /api/users/invite route). Generates a temporary password exactly like
// /api/users/invite does (crypto.randomBytes + bcrypt), returns it once in
// the response for the operator to hand off. Feature flags default true,
// status defaults ACTIVE (schema defaults — not set explicitly in the
// create call unless the operator overrides them).

PATCH /api/platform/tenants/[id]
// Body: any subset of { status, service_tier, email_enabled,
// whatsapp_enabled, ai_enabled }. Updates only the fields present in the
// body (partial update, matching the existing AI-provider PATCH pattern).
```

No `DELETE` — suspending is the deletion-equivalent for a client organization; permanently destroying a tenant's data isn't a workflow this pass builds (matches the plan's own past reluctance to add destructive endpoints without a specific, named need).

## 6. Enforcement

**Suspension** is checked once, at login (`/api/auth/login`): after the bcrypt check succeeds, if `user.tenant.status === 'SUSPENDED'`, respond `403` with a clear message ("Your organization's access has been suspended. Contact Stemlyn support.") instead of setting a session. This is a deliberate scope boundary, not an oversight: a session already in progress when a tenant gets suspended keeps working until that user logs out and back in. Enforcing suspension on every single request would mean a `Tenant` lookup (via `sessionUser.tenant_id`) inside `getSessionUser()` itself — the one function every route in the app calls — turning a cheap, frequent operation into a heavier one for a case (suspend-mid-session) that's rare and not time-critical. If that tradeoff turns out to matter in practice, moving the check into `resolveSessionUser()` is a small, contained change to make later.

**Feature flags** gate *creation* of new connections/providers, not existing ones:
- `email_enabled: false` → `POST /api/settings/email-connections` returns `403` ("Email is not enabled for your organization").
- `whatsapp_enabled: false` → `POST /api/settings/whatsapp-connections` returns `403` (same message pattern).
- `ai_enabled: false` → `POST /api/settings/ai-providers` returns `403` (same pattern).

Already-existing connections/configs for a tenant whose flag later gets turned off keep functioning — unwinding an active IMAP-polled mailbox or a live AI provider when a flag flips is a bigger integration into background job logic than this pass needs, and isn't what "control what a client can set up going forward" requires.

## 7. UI

`/platform/tenants`: a list (name, status badge, service tier, feature-flag badges, user count, created date) — mirrors the existing settings pages' card-list pattern (e.g. AI Provider settings). "New Tenant" opens a form: org name, service tier (optional select, blank/unset plus the 4 values with these exact display labels), first user's email + full name:

| Stored value | Displayed label |
|---|---|
| (unset) | No tier assigned |
| `LAYER_1` | Layer 1 — Revenue Continuity Audit |
| `LAYER_2` | Layer 2 — Revenue Flow Architecture |
| `LAYER_3` | Layer 3 — Continuity Infrastructure |
| `LAYER_4` | Layer 4 — Escalation Intelligence System |

Submitting shows the returned temporary password once, same UX as the existing user-invite flow. Each tenant row has an edit affordance for status (Active/Suspended toggle) and the three feature-flag toggles.

## 8. Testing

`node --test`, colocated `.test.ts` files, matching every other module in this codebase.

- No new pure-logic module is created by this pass (the tenant-creation transaction and flag updates are thin Prisma wrappers, consistent with how `/api/users/invite` and the AI-provider routes are untested route handlers in this codebase's existing convention) — verification is via `tsc`, the full test suite (regression), and a manual pass through the actual `/platform/tenants` UI plus a `403` check hitting `/api/platform/tenants` as a non-`SUPER_ADMIN` session.
- One thing worth a real test: the login route's new suspension check. Since `/api/auth/login` still has no dedicated test file (an existing gap in this codebase, not introduced here), this is verified manually — log in as a user in a tenant flipped to `SUSPENDED`, confirm `403` and no session cookie is set.

## 9. Rollback

Fully additive — four new nullable/defaulted columns, three new route files, one new top-level UI area. Nothing existing is modified except adding fields to `Tenant` (no existing field, relation, or route changes). Revertable with `git revert` and a down-migration dropping the four columns.
