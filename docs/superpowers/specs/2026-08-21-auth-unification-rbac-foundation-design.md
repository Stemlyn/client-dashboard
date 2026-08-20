# Auth Unification & RBAC Foundation — Design

**Status:** Approved for implementation
**Sub-project:** #1 of the RBAC roadmap (real auth + route guards). Full 4-tier team-management UI, `Department` restructuring into a fixed enum, and the `department_teams` table are explicitly out of scope for this pass — see §6.

## 1. Goal

Replace the current auth workaround — a boolean `demo_session` cookie plus a
single hardcoded dev-mode mock user (`NEXT_PUBLIC_MOCK_USER_ID`) — with real
per-user sessions, so the app can tell *which* user is making a request. This
is the prerequisite for any real role-based access control: today, nothing
enforces `admin` vs `manager` vs `agent` at all, because nothing knows who's
logged in.

This directly unblocks the AI Provider settings work merged earlier today —
right now, any user (or the hardcoded dev mock) can read/write AI provider
credentials with no gate at all.

## 2. Current state (confirmed by reading the code, not assumed)

- **Two disconnected identity tables.** `TempAuthUser` (`email`, `password`
  bcrypt hash) holds login credentials. `User` (`email`, `full_name`, `role`,
  `tenant_id`, `department_id`) holds the business profile used everywhere
  else (`/api/me`, ticket assignment, etc.). The 3 existing rows in each
  table share the same emails but are never joined — login checks one table,
  the rest of the app reads the other.
- **The session cookie carries no identity.** `demo_session` is set to the
  literal string `'true'`. `middleware.ts` only checks the cookie *exists* —
  it never reads who it belongs to.
- **Every request resolves "current user" via `NEXT_PUBLIC_MOCK_USER_ID`,
  an env var — not the session.** This is not limited to dev mode: it's the
  only mechanism that exists. Confirmed via `grep`: **37 files** read
  `NEXT_PUBLIC_MOCK_USER_ID` / `NEXT_PUBLIC_MOCK_TENANT_ID` directly,
  spanning nearly every API route in the app.
- **Existing `role` values are free text:** `admin`, `manager`, `agent` (3
  seeded users, confirmed by querying the dev DB). No `SUPER_ADMIN`-equivalent
  exists today — every existing row is tenant-scoped.

## 3. Data model changes

```prisma
model User {
  id                    String   @id @default(uuid())
  email                 String   @unique
  full_name             String
  role                  String   // 'SUPER_ADMIN' | 'ORG_ADMIN' | 'DEPT_LEAD' | 'DEPT_AGENT'
  password_hash         String   // NEW — bcrypt hash, merged in from TempAuthUser
  tenant_id             String?  // NEW: nullable — SUPER_ADMIN rows have no tenant
  department_id         String?
  // ...unchanged fields below (signature_*, recovery_email*, timestamps)

  tenant     Tenant?     @relation(fields: [tenant_id], references: [id], onDelete: Cascade)
  department Department? @relation(fields: [department_id], references: [id], onDelete: SetNull)
  // ...unchanged relations
}
```

`TempAuthUser` model and `temp_auth_users` table are dropped once migrated.

**Role value migration** (data migration, run once as part of the
`password_hash` migration):

| Old `role` | New `role` |
|---|---|
| `admin` | `ORG_ADMIN` |
| `manager` | `DEPT_LEAD` |
| `agent` | `DEPT_AGENT` |

No existing row becomes `SUPER_ADMIN` automatically — that tier is new and
starts empty. Creating the first `SUPER_ADMIN` row is a manual/seed-script
step (out of scope here to build a UI for it — there's no one to gate a
"create super admin" UI behind yet).

`tenant_id` changes from required to optional on `User` specifically to
support `SUPER_ADMIN` rows, which are cross-tenant by definition. Every
existing query that assumes `user.tenant_id` is non-null (the 37 files
above, effectively) needs this checked case-by-case during Step 3 — most of
them are tenant-scoped routes that a `SUPER_ADMIN` wouldn't call through the
same code path anyway, but each needs a look rather than a blanket assumption.

## 4. Session mechanism

New file `core/auth/session-token.ts` (naming matches existing
`core/auth/session.ts`, `core/auth/temp-auth.service.ts`):

- Token shape: `base64url(JSON.stringify({ userId, issuedAt }))` + `.` +
  HMAC-SHA256 signature over that payload, using Node's built-in
  `crypto.createHmac` — same primitive already used in this codebase for
  `lib/whatsapp-webhook-verify.ts`'s signature check. No new dependency.
- New required env var: `SESSION_SECRET` (parallel to the existing
  `EMAIL_CREDENTIALS_ENCRYPTION_KEY` pattern in `lib/crypto.ts`) — at least
  32 random bytes (`openssl rand -hex 32`), stored in `.env`, never
  committed. A weak or guessable secret lets an attacker forge sessions, so
  this isn't a cosmetic requirement.
- `core/auth/session.ts` changes:
  - `setDemoSession()` → `setSession(userId: string)`: signs a token, sets it
    as the `demo_session` cookie value (same cookie name/flags — httpOnly,
    secure in prod, sameSite lax, 1-day maxAge — kept as-is).
  - `hasDemoSession(): Promise<boolean>` → `getSessionUser():
    Promise<User | null>`: reads the cookie, verifies the HMAC signature
    (constant-time comparison), and if valid, loads the `User` row by
    `userId`. Returns `null` on missing cookie, bad signature, or a
    `userId` that no longer resolves to a row (e.g. deleted user) — never
    throws for an absent/invalid session, since callers need to treat that
    as "not logged in," not a 500.
  - `clearDemoSession()` → `clearSession()`: unchanged behavior, deletes
    the cookie.
- `middleware.ts`: still only checks cookie *presence* for the redirect
  gate (verifying the HMAC signature on every request in middleware, which
  runs on the edge runtime, adds complexity for marginal benefit — full
  verification happens in `getSessionUser()`, which every protected route
  already needs to call to get the actual user). This is a deliberate
  two-layer check: middleware = "is there plausibly a session," route
  handlers via `getSessionUser()` = "is it valid, and who is it."

## 5. Login route & dev mode

`app/api/auth/temp-login/route.ts` → rename to `app/api/auth/login/route.ts`
(the `temp-` prefix and the file's own "TEMP AUTH WORKAROUND" comment stop
being accurate once this lands):

- Looks up `User` by email (not `TempAuthUser`), compares
  `bcrypt.compare(password, user.password_hash)`.
- On success: `setSession(user.id)` instead of `setDemoSession()`.
- Same 400/401/500 response shapes as today.

**Dev mode** (`NEXT_PUBLIC_DEV_MODE=true`): instead of `getDevMockUser()`
fabricating a user object from env vars, the login page (or a dev-only
auto-login effect) signs in as the real seeded `User` row matching
`NEXT_PUBLIC_MOCK_USER_ID` through the *same* `setSession()` call production
login uses. `core/auth/temp-auth.service.ts` (`isDevMode`,
`getDevMockUser()`, `DevMockUser`) is deleted — there is no longer a
separate "mock user" shape, because there's no longer a separate code path.
This is what makes Step 3's RBAC guards trustworthy in dev: they run against
a real `User.role`, not an unconditionally-admin fabricated object.

## 6. Route enforcement (RBAC guards — the foundation, not the full matrix)

New file `core/auth/rbac.ts`:

```ts
export function requireRole(user: User, allowed: string[]): void {
    if (!allowed.includes(user.role)) {
        throw new ForbiddenError(`Requires one of: ${allowed.join(', ')}`);
    }
}
```

Applied narrowly in this pass — only where your permission matrix gives an
unambiguous, already-existing route to gate:

- **`app/api/settings/ai-providers/**`**: `requireRole(user, ['SUPER_ADMIN'])`.
  This is the one route your matrix explicitly names ("AI Provider & API
  Credential Config"). Email/WhatsApp connection settings are **not** gated
  to `SUPER_ADMIN` in this pass — your matrix doesn't call them out, and
  they're organization-owned infrastructure (each tenant connects its own
  mailbox), not platform infrastructure. If you want those locked down too,
  say so and I'll add them.
- **Every other route** (the 36 remaining files) switches its "who is the
  current user" line from `getDevMockUser()`/env vars to
  `await getSessionUser()`, gaining real tenant/department scoping for free
  (most of them already filter by `tenant_id` — they just start getting the
  *real* one) — but does **not** gain new role checks in this pass. Building
  out the full permission matrix (department-scoped queue management,
  ticket-assignment guards, team-invite guards) is real, separate work
  deserving its own design pass once this foundation exists — bolting 15+
  distinct authorization rules onto already-existing routes in the same pass
  as "make sessions real" is exactly the kind of scope-stacking that's
  caused problems earlier in this project when specs blurred multiple
  subsystems together.

**Explicit non-goals for this pass:** the `department_teams` table, a fixed
`department_type` enum (LEADS/SUPPORT/GENERAL_COMMS) replacing the current
free-text `Department` model, the Users/Roles/Departments settings UI
(currently 8–19 line stubs), and enforcement for anything beyond the one
named AI-provider route. These are real, but they're sub-project #2 (RBAC UI
+ full permission matrix), once real sessions exist to build them on.

## 7. Testing

`node --test`, colocated `.test.ts`, matching every other module here.

- `session-token.test.ts`: sign → verify round-trip succeeds; tampered
  payload fails verification; tampered signature fails verification;
  expired/malformed token returns null, doesn't throw.
- `session.test.ts` (or extend existing `core/auth` tests if present):
  `getSessionUser()` returns `null` for no cookie, bad signature, and a
  `userId` with no matching row; returns the real `User` for a valid token.
- `rbac.test.ts`: `requireRole` allows a listed role, throws `ForbiddenError`
  for an unlisted one.
- Manual verification: login as each of the 3 migrated users, confirm
  `/api/me` reflects the real logged-in identity (not always the same mock
  user regardless of who "logged in"); confirm a non-`SUPER_ADMIN` user gets
  403 from `/api/settings/ai-providers`.

## 8. Rollback

The `password_hash`/role-value migration is one-directional in spirit (old
`TempAuthUser` table is dropped) but reversible via `git revert` on the
migration commit plus a down-migration, same as every other migration in
this project — no data is destroyed that isn't first copied forward (every
`TempAuthUser` row's password hash moves into the matching `User` row before
the table is dropped, checked by row count before/after).
