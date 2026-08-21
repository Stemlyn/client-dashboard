# Auth Unification & RBAC Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the boolean `demo_session` cookie + hardcoded `NEXT_PUBLIC_MOCK_USER_ID` env var (used by 40+ files as "the current user") with real per-user sessions backed by an HMAC-signed cookie and a merged `User` identity table, then apply the first real RBAC guard (`SUPER_ADMIN`-only AI provider config).

**Architecture:** Merge `TempAuthUser`'s credentials into `User` (`password_hash`), sign session cookies with HMAC-SHA256 (`core/auth/session-token.ts`, reusing the primitive already used by `lib/whatsapp-webhook-verify.ts` — no new dependency), and add `core/auth/session.ts#getSessionUser()` as the one function every route calls to resolve "who is this." Every route that currently reads the mock env vars directly switches to calling it. Three background/webhook-triggered files are explicitly excluded (see Task 15) because they have no request session to resolve.

**Tech Stack:** Node's built-in `crypto` (HMAC + `timingSafeEqual`), `bcryptjs` (already a dependency), Prisma + SQLite, `node --test`.

---

## File-by-file scope summary

**In scope — converted to `getSessionUser()`:** ~30 route files across `me/*`, `notifications/*`, `settings/signatures/*`, `settings/whatsapp-connections/*`, `emails/*` (excluding two, see below), `escalations/*`, `work-items/*`, `users/*`, `departments`, `dashboard/metrics`, `attachments/[id]`, plus `lib/ai/config-access.ts` and `lib/email-connections.ts` (refactored to accept a `tenantId` parameter) and their 9 route call sites.

**Explicitly excluded from this pass (documented, not silently skipped):**
- `lib/automation.ts`, `lib/ingest-email.ts`, `lib/ingest-whatsapp.ts` — their `notifyUserId = event.assigned_user_id ?? process.env.NEXT_PUBLIC_MOCK_USER_ID` is a **fallback default assignee for background/webhook-triggered ingestion**, not "who is making this request." There is no session in a webhook handler. Converting this needs its own product decision (notify a department lead? leave unassigned?) — out of scope for an auth-mechanism change.
- `app/api/emails/check-sla/route.ts` — called from `instrumentation.ts` (a system-triggered background sweep), never from a browser request. No session exists in that context.
- `app/api/emails/ingest/route.ts` — confirmed via `grep` to have **zero callers** anywhere in this codebase (real IMAP ingestion goes through `lib/imap-poll.ts` directly, bypassing this HTTP route). Likely a placeholder for a future inbound-mail webhook provider. Converting it to require a user session would preemptively break that undetermined future use.

**Special handling:** `app/api/auth/recover/request/route.ts` is intentionally unauthenticated (public "forgot password" flow — looks up the target by submitted email). It gets its `tenantId` from the looked-up `User` row instead of a session or env var (Task 16).

**Beyond the env-var call sites — direct `TempAuthUser` writers (found via a second grep, `grep -rl "tempAuthUser"`, not caught by the `NEXT_PUBLIC_MOCK` search):** `app/api/me/password/route.ts`, `app/api/me/email/confirm-change/route.ts`, `app/api/auth/recover/confirm/route.ts`, and `app/api/users/[id]/reset-password/route.ts` all read or write `prisma.tempAuthUser` directly. Since Task 1 drops that table, these four need real logic changes (moving password/email operations onto `User.password_hash`/`User.email` directly), not just an identity-resolution swap — handled in Task 7 (first two) and the new Task 17 (last two).

---

### Task 1: Schema — merge credentials into `User`, drop `TempAuthUser`

**Files:**
- Modify: `prisma/schema.prisma`

- [ ] **Step 1: Edit the `User` model**

Find (around line 46):
```prisma
model User {
  id                    String   @id @default(uuid())
  email                 String   @unique
  full_name             String
  role                  String
  tenant_id             String
  department_id         String?
```

Replace with:
```prisma
model User {
  id                    String   @id @default(uuid())
  email                 String   @unique
  full_name             String
  role                  String   // 'SUPER_ADMIN' | 'ORG_ADMIN' | 'DEPT_LEAD' | 'DEPT_AGENT'
  password_hash         String
  tenant_id             String?  // null only for SUPER_ADMIN (platform-level, cross-tenant)
  department_id         String?
```

Find:
```prisma
  tenant     Tenant      @relation(fields: [tenant_id], references: [id], onDelete: Cascade)
```

Replace with:
```prisma
  tenant     Tenant?     @relation(fields: [tenant_id], references: [id], onDelete: Cascade)
```

- [ ] **Step 2: Remove `TempAuthUser`**

Find and delete this entire block (around line 393):
```prisma
model TempAuthUser {
  id         String   @id @default(uuid())
  email      String   @unique
  password   String
  created_at DateTime @default(now())

  @@map("temp_auth_users")
}
```

- [ ] **Step 3: Generate the migration (create-only, so we can hand-edit it before applying)**

Run: `npx prisma migrate dev --name merge_user_credentials_and_rbac_roles --create-only`

SQLite can't add a `NOT NULL` column without a default via a plain `ALTER TABLE`, and `tenant_id` is changing from required to optional — Prisma's migration engine handles both by rebuilding the `users` table (create new table with the new shape, copy rows, drop old, rename). Expected: a new migration folder under `prisma/migrations/` containing a multi-step `CREATE TABLE new_users ... / INSERT INTO new_users SELECT ... / DROP TABLE users / ALTER TABLE new_users RENAME TO users` sequence, plus a `DROP TABLE temp_auth_users` at the end. **Do not run `prisma migrate dev` without `--create-only` here** — the generated `INSERT INTO new_users SELECT ...` step will try to populate `password_hash` from nothing (no source column exists yet) and either fail on the `NOT NULL` constraint or silently insert an empty string depending on the exact generated SQL; either way it must be hand-edited before applying, per Step 4.

- [ ] **Step 4: Hand-edit the generated migration to backfill `password_hash` and remap `role`**

Open the generated `migration.sql`. Find the `INSERT INTO "new_users" SELECT ...` line (or equivalent — Prisma may generate it as a plain column copy). Before that `INSERT`, insert these three statements, and change the `INSERT`'s selected `role`/`password_hash` values to draw from `temp_auth_users` and the mapping table below, using SQLite's `CASE` for the role remap:

```sql
-- Backfill password_hash from temp_auth_users by matching email, and remap role values.
-- Run BEFORE the users table is rebuilt/copied so the new table gets correct data in one pass.
```

Modify the `INSERT INTO "new_users" (...) SELECT ...` statement's `role` and add `password_hash` to its column list and source expression:

```sql
INSERT INTO "new_users" ("id", "email", "full_name", "role", "password_hash", "tenant_id", "department_id", "signature_html", "signature_auto_new", "signature_auto_reply", "recovery_email", "recovery_email_verified", "created_at", "updated_at")
SELECT
  "id", "email", "full_name",
  CASE "role"
    WHEN 'admin' THEN 'ORG_ADMIN'
    WHEN 'manager' THEN 'DEPT_LEAD'
    WHEN 'agent' THEN 'DEPT_AGENT'
    ELSE "role"
  END,
  (SELECT "password" FROM "temp_auth_users" WHERE "temp_auth_users"."email" = "users"."email"),
  "tenant_id", "department_id", "signature_html", "signature_auto_new", "signature_auto_reply",
  "recovery_email", "recovery_email_verified", "created_at", "updated_at"
FROM "users";
```

(Adjust the exact column list to match whatever Prisma actually generated — the column *names* won't change, only confirm the order/completeness matches the generated `CREATE TABLE "new_users"` statement directly above it in the same file.)

Confirm the migration still ends with `DROP TABLE "temp_auth_users";` (Prisma generates this automatically from removing the model in Step 2) — if it's missing, add it as the final statement.

- [ ] **Step 5: Apply and verify**

Run: `npx prisma migrate dev`
Expected: migration applies cleanly, `npx prisma generate` runs automatically.

Run this verification script:
```bash
node --input-type=module -e "
import { prisma } from './lib/db.ts';
const users = await prisma.user.findMany({ select: { email: true, role: true, password_hash: true } });
console.log(JSON.stringify(users, null, 2));
const orphaned = users.filter(u => !u.password_hash);
if (orphaned.length > 0) { console.error('MIGRATION GAP:', orphaned); process.exit(1); }
console.log('OK — all users have a password_hash, roles remapped');
process.exit(0);
"
```
Expected: all 3 seeded users show `role` as one of `ORG_ADMIN`/`DEPT_LEAD`/`DEPT_AGENT` (not `admin`/`manager`/`agent`), and every row has a non-empty `password_hash` matching what was in `temp_auth_users` before the drop.

- [ ] **Step 6: Commit**

```bash
git add prisma/schema.prisma prisma/migrations
git commit -m "feat(auth): merge TempAuthUser credentials into User, add SUPER_ADMIN-capable role values"
```

---

### Task 2: `core/auth/session-token.ts` — HMAC-signed token sign/verify

**Files:**
- Create: `core/auth/session-token.ts`
- Test: `core/auth/session-token.test.ts`

- [ ] **Step 1: Write the failing tests**

```ts
// core/auth/session-token.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { signSessionToken, verifySessionToken } from './session-token.ts';

const originalSecret = process.env.SESSION_SECRET;

function withSecret(value: string, fn: () => void) {
    process.env.SESSION_SECRET = value;
    try { fn(); } finally { process.env.SESSION_SECRET = originalSecret; }
}

test('signSessionToken/verifySessionToken: round-trip returns the original userId', () => {
    withSecret('test-secret-at-least-32-bytes-long-xxxxxx', () => {
        const token = signSessionToken('user-123');
        assert.equal(verifySessionToken(token), 'user-123');
    });
});

test('verifySessionToken: tampered payload fails verification', () => {
    withSecret('test-secret-at-least-32-bytes-long-xxxxxx', () => {
        const token = signSessionToken('user-123');
        const [payload, signature] = token.split('.');
        const tamperedPayload = Buffer.from(JSON.stringify({ userId: 'user-999', issuedAt: Date.now() })).toString('base64url');
        assert.equal(verifySessionToken(`${tamperedPayload}.${signature}`), null);
        void payload;
    });
});

test('verifySessionToken: tampered signature fails verification', () => {
    withSecret('test-secret-at-least-32-bytes-long-xxxxxx', () => {
        const token = signSessionToken('user-123');
        const [payload] = token.split('.');
        assert.equal(verifySessionToken(`${payload}.0000000000000000000000000000000000000000000000000000000000000000`), null);
    });
});

test('verifySessionToken: malformed token (no dot separator) returns null, does not throw', () => {
    withSecret('test-secret-at-least-32-bytes-long-xxxxxx', () => {
        assert.equal(verifySessionToken('not-a-real-token'), null);
    });
});

test('verifySessionToken: empty string returns null', () => {
    withSecret('test-secret-at-least-32-bytes-long-xxxxxx', () => {
        assert.equal(verifySessionToken(''), null);
    });
});

test('signSessionToken: throws clearly if SESSION_SECRET is not configured', () => {
    withSecret('', () => {
        assert.throws(() => signSessionToken('user-123'), /SESSION_SECRET/);
    });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `node --test core/auth/session-token.test.ts`
Expected: FAIL with "Cannot find module './session-token.ts'"

- [ ] **Step 3: Implement**

```ts
// core/auth/session-token.ts
import { createHmac, timingSafeEqual } from 'crypto';

interface SessionPayload {
    userId: string;
    issuedAt: number;
}

function getSecret(): string {
    const secret = process.env.SESSION_SECRET;
    if (!secret) {
        throw new Error('SESSION_SECRET is not configured — cannot sign or verify session tokens');
    }
    return secret;
}

function sign(payloadB64: string, secret: string): string {
    return createHmac('sha256', secret).update(payloadB64, 'utf8').digest('hex');
}

/**
 * Signs a session token carrying userId — HMAC-SHA256 over a base64url
 * JSON payload, same primitive already used by
 * lib/whatsapp-webhook-verify.ts's signature check. No new dependency.
 */
export function signSessionToken(userId: string): string {
    const payload: SessionPayload = { userId, issuedAt: Date.now() };
    const payloadB64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const signature = sign(payloadB64, getSecret());
    return `${payloadB64}.${signature}`;
}

/**
 * Verifies a session token's signature and returns the userId, or null for
 * any invalid/tampered/malformed token — never throws for bad input, so
 * callers can treat a bad cookie the same as "not logged in."
 */
export function verifySessionToken(token: string): string | null {
    if (!token || !token.includes('.')) return null;
    const [payloadB64, providedSignature] = token.split('.');
    if (!payloadB64 || !providedSignature) return null;

    let secret: string;
    try {
        secret = getSecret();
    } catch {
        return null;
    }

    const expectedSignature = sign(payloadB64, secret);
    const providedBuf = Buffer.from(providedSignature, 'hex');
    const expectedBuf = Buffer.from(expectedSignature, 'hex');
    if (providedBuf.length !== expectedBuf.length || !timingSafeEqual(providedBuf, expectedBuf)) {
        return null;
    }

    try {
        const payload: SessionPayload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
        return typeof payload.userId === 'string' ? payload.userId : null;
    } catch {
        return null;
    }
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `node --test core/auth/session-token.test.ts`
Expected: `# pass 6`

- [ ] **Step 5: Commit**

```bash
git add core/auth/session-token.ts core/auth/session-token.test.ts
git commit -m "feat(auth): add HMAC-signed session token sign/verify"
```

---

### Task 3: `core/auth/session.ts` — real `getSessionUser()`

**Files:**
- Modify: `core/auth/session.ts`
- Test: `core/auth/session.test.ts`

Current file (for reference — full contents):
```ts
import { cookies } from 'next/headers';

export const DEMO_SESSION_COOKIE = 'demo_session';

export async function setDemoSession() {
    const cookieStore = await cookies();
    cookieStore.set(DEMO_SESSION_COOKIE, 'true', {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        maxAge: 60 * 60 * 24,
        path: '/',
    });
}

export async function hasDemoSession(): Promise<boolean> {
    const cookieStore = await cookies();
    return cookieStore.has(DEMO_SESSION_COOKIE);
}

export async function clearDemoSession() {
    const cookieStore = await cookies();
    cookieStore.delete(DEMO_SESSION_COOKIE);
}
```

- [ ] **Step 1: Write the failing test**

`core/auth/session.ts` calls `next/headers`' `cookies()`, which only works inside a Next.js request context — it cannot be unit-tested with plain `node --test` the way `session-token.ts` was. Instead, this task tests the pure logic by extracting a `resolveSessionUser(cookieValue: string | undefined): Promise<User | null>` helper that takes the cookie value as a plain argument (testable) and has the exported `getSessionUser()` be a thin wrapper that reads the cookie and delegates to it — same pure/impure split already used by `lib/ai/manager.ts` (`buildProvider` vs `getActiveProvider`) earlier in this codebase.

```ts
// core/auth/session.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { signSessionToken } from './session-token.ts';
import { resolveSessionUser } from './session.ts';
import { prisma } from '../../lib/db.ts';

const originalSecret = process.env.SESSION_SECRET;
process.env.SESSION_SECRET = 'test-secret-at-least-32-bytes-long-xxxxxx';

test('resolveSessionUser: undefined cookie returns null', async () => {
    assert.equal(await resolveSessionUser(undefined), null);
});

test('resolveSessionUser: malformed token returns null', async () => {
    assert.equal(await resolveSessionUser('garbage'), null);
});

test('resolveSessionUser: valid token for a userId with no matching User row returns null', async () => {
    const token = signSessionToken('does-not-exist-in-db');
    assert.equal(await resolveSessionUser(token), null);
});

test('resolveSessionUser: valid token for a real user returns that User row', async (t) => {
    const testUser = await prisma.user.findFirst();
    if (!testUser) {
        t.skip('no seeded User row in this dev DB to test against');
        return;
    }
    const token = signSessionToken(testUser.id);
    const resolved = await resolveSessionUser(token);
    assert.ok(resolved);
    assert.equal(resolved.id, testUser.id);
});

process.env.SESSION_SECRET = originalSecret;
```

- [ ] **Step 2: Run to verify it fails**

Run: `node --test core/auth/session.test.ts`
Expected: FAIL — `resolveSessionUser` is not exported yet.

- [ ] **Step 3: Implement**

Replace the full contents of `core/auth/session.ts`:

```ts
import { cookies } from 'next/headers';
import { prisma } from '@/lib/db';
import type { User } from '@prisma/client';
import { signSessionToken, verifySessionToken } from './session-token';

export const SESSION_COOKIE = 'demo_session';

/**
 * Pure(r) core: given a cookie value, resolves it to a real User row or
 * null. Split out from getSessionUser() so it's testable without a Next.js
 * request context — same pure/impure split as lib/ai/manager.ts's
 * buildProvider vs getActiveProvider.
 */
export async function resolveSessionUser(cookieValue: string | undefined): Promise<User | null> {
    if (!cookieValue) return null;
    const userId = verifySessionToken(cookieValue);
    if (!userId) return null;
    return prisma.user.findUnique({ where: { id: userId } });
}

/** Signs a session for userId and sets it as the session cookie. */
export async function setSession(userId: string) {
    const cookieStore = await cookies();
    cookieStore.set(SESSION_COOKIE, signSessionToken(userId), {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        maxAge: 60 * 60 * 24,
        path: '/',
    });
}

/**
 * Reads the current request's session cookie and resolves it to a real
 * User row, or null if there's no session, it's invalid/tampered, or the
 * user it names no longer exists. Every route that needs "who is making
 * this request" calls this — never reads the cookie or an env var itself.
 */
export async function getSessionUser(): Promise<User | null> {
    const cookieStore = await cookies();
    return resolveSessionUser(cookieStore.get(SESSION_COOKIE)?.value);
}

export async function clearSession() {
    const cookieStore = await cookies();
    cookieStore.delete(SESSION_COOKIE);
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `node --test core/auth/session.test.ts`
Expected: `# pass 4` (or `3 pass, 1 skipped` if the dev DB has no seeded users at test time)

- [ ] **Step 5: Commit**

```bash
git add core/auth/session.ts core/auth/session.test.ts
git commit -m "feat(auth): replace boolean demo session with real getSessionUser()"
```

---

### Task 4: `core/auth/rbac.ts` — role guard

**Files:**
- Create: `core/auth/rbac.ts`
- Test: `core/auth/rbac.test.ts`

- [ ] **Step 1: Write the failing tests**

```ts
// core/auth/rbac.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { requireRole, ForbiddenError } from './rbac.ts';

test('requireRole: does not throw when the role is in the allowed list', () => {
    assert.doesNotThrow(() => requireRole('SUPER_ADMIN', ['SUPER_ADMIN', 'ORG_ADMIN']));
});

test('requireRole: throws ForbiddenError when the role is not in the allowed list', () => {
    assert.throws(() => requireRole('DEPT_AGENT', ['SUPER_ADMIN']), ForbiddenError);
});

test('ForbiddenError: message names the roles that would have been allowed', () => {
    try {
        requireRole('DEPT_AGENT', ['SUPER_ADMIN', 'ORG_ADMIN']);
        assert.fail('expected requireRole to throw');
    } catch (error) {
        assert.ok(error instanceof ForbiddenError);
        assert.match(error.message, /SUPER_ADMIN/);
        assert.match(error.message, /ORG_ADMIN/);
    }
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `node --test core/auth/rbac.test.ts`
Expected: FAIL with "Cannot find module './rbac.ts'"

- [ ] **Step 3: Implement**

```ts
// core/auth/rbac.ts

export class ForbiddenError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'ForbiddenError';
    }
}

/**
 * Throws ForbiddenError if role isn't in allowed. Pure, no I/O — route
 * handlers catch ForbiddenError and translate it to a 403 response (see
 * Task 8's guard wiring for the exact pattern).
 */
export function requireRole(role: string, allowed: string[]): void {
    if (!allowed.includes(role)) {
        throw new ForbiddenError(`Requires one of: ${allowed.join(', ')}`);
    }
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `node --test core/auth/rbac.test.ts`
Expected: `# pass 3`

- [ ] **Step 5: Commit**

```bash
git add core/auth/rbac.ts core/auth/rbac.test.ts
git commit -m "feat(auth): add requireRole RBAC guard"
```

---

### Task 5: Login route — real credentials, delete dev-mode mock

**Files:**
- Create: `app/api/auth/login/route.ts`
- Delete: `app/api/auth/temp-login/route.ts`
- Delete: `core/auth/temp-auth.service.ts`
- Modify: `components/auth/login-form.tsx:21`
- Modify: `app/api/me/password/route.ts` (comment only, line ~9)

- [ ] **Step 1: Create the new login route**

```ts
// app/api/auth/login/route.ts
import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/db';
import { setSession } from '@/core/auth/session';

/**
 * POST /api/auth/login
 *
 * Real per-user credential check against User.password_hash.
 */
export async function POST(request: Request) {
    try {
        const { email, password } = await request.json();

        if (!email || !password) {
            return Response.json({ error: 'Email and password are required' }, { status: 400 });
        }

        const user = await prisma.user.findUnique({
            where: { email: email.toLowerCase() },
        });

        if (!user || !(await bcrypt.compare(password, user.password_hash))) {
            return Response.json({ error: 'Invalid email or password' }, { status: 401 });
        }

        await setSession(user.id);

        return Response.json({ success: true });
    } catch (error: unknown) {
        console.error('Login error:', error);
        return Response.json({ error: 'Internal server error' }, { status: 500 });
    }
}
```

- [ ] **Step 2: Delete the old route and dev-mode mock service**

```bash
rm "app/api/auth/temp-login/route.ts"
rm "core/auth/temp-auth.service.ts"
```

- [ ] **Step 3: Update the login form's fetch target**

In `components/auth/login-form.tsx`, find (line 21):
```ts
            const response = await fetch('/api/auth/temp-login', {
```
Replace with:
```ts
            const response = await fetch('/api/auth/login', {
```

- [ ] **Step 4: Typecheck**

(`app/api/me/password/route.ts`'s stale `/api/auth/temp-login` comment reference needs no separate fix here — Task 7 Step 2 replaces this file's entire contents, docstring included, so editing it now would just be immediately overwritten.)

Run: `npx tsc --noEmit`
Expected: errors only from files not yet converted in later tasks (`core/auth/temp-auth.service.ts` deletion will surface any remaining importers — if `npx tsc --noEmit` shows an import error for a file not otherwise in this plan's scope, stop and report it rather than guessing a fix).

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat(auth): real login against User.password_hash, remove dev-mode mock user"
```

---

### Task 6: Confirm dev mode has no separate login path to rewire

**Files:** none — verification only.

Confirmed by reading `components/auth/login-form.tsx` and `app/(auth)/login/page.tsx` in full while writing this plan: there is no client-side dev-mode auto-login or bypass anywhere — `NEXT_PUBLIC_DEV_MODE`/`NEXT_PUBLIC_MOCK_USER_ID` were only ever read server-side, inside `getDevMockUser()` (deleted in Task 5). There is nothing to rewire; every login, dev or otherwise, already goes through the one real form → `POST /api/auth/login` → `setSession()` path once Task 5 lands.

- [ ] **Step 1: Manual verification**

Start the dev server, load `/login`, log in as the seeded user matching `NEXT_PUBLIC_MOCK_USER_ID` using its real password (the one set when its `temp_auth_users` row — now merged into `User.password_hash` by Task 1 — was originally created; check `.env.local`/any seed script for the known dev password if it's not already memorized). Confirm it lands in the dashboard and `/api/me` (once Task 7 converts it) reflects that real user's identity.

---

### Task 7: Convert `app/api/me/**` (7 files) to `getSessionUser()`

**Files:**
- Modify: `app/api/me/route.ts`
- Modify: `app/api/me/password/route.ts`
- Modify: `app/api/me/recovery-email/route.ts`
- Modify: `app/api/me/recovery-email/request/route.ts`
- Modify: `app/api/me/recovery-email/confirm/route.ts`
- Modify: `app/api/me/email/request-change/route.ts`
- Modify: `app/api/me/email/confirm-change/route.ts`

The mechanical pattern applied to every file in this task and the four that follow it: add `import { getSessionUser } from '@/core/auth/session';` at the top, replace the env-var read with a session resolve + 401 guard, then replace every remaining reference to the old variable name with the session user's field. **A missing/invalid session now returns 401 "Not authenticated," replacing the old inconsistent 500 "Mock user not configured" — this is a deliberate, uniform improvement**, not a preserved quirk (401 is the correct status for "you're not logged in").

- [ ] **Step 1: `app/api/me/route.ts`**

Find:
```ts
export async function GET() {
    try {
        const mockUserId = process.env.NEXT_PUBLIC_MOCK_USER_ID;

        if (!mockUserId) {
            return Response.json({ error: 'Mock user not configured' }, { status: 500 });
        }

        const user = await prisma.user.findUnique({
            where: { id: mockUserId },
            include: { tenant: { select: { name: true } }, department: { select: { name: true } } },
        });

        if (!user) {
            return Response.json({ error: 'User not found' }, { status: 404 });
        }
```

Replace with:
```ts
export async function GET() {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }

        const user = await prisma.user.findUnique({
            where: { id: sessionUser.id },
            include: { tenant: { select: { name: true } }, department: { select: { name: true } } },
        });

        if (!user) {
            return Response.json({ error: 'User not found' }, { status: 404 });
        }
```

Add the import at the top of the file:
```ts
import { getSessionUser } from '@/core/auth/session';
```

- [ ] **Step 2: `app/api/me/password/route.ts` — full rewrite**

This route currently reads `authRecord = await prisma.tempAuthUser.findUnique(...)` and writes `prisma.tempAuthUser.update(...)` directly — not just the env var. Since Task 1 drops `TempAuthUser` entirely and merges its password into `User.password_hash`, this route needs its core logic changed, not just the identity-resolution line. Replace the full file:

```ts
import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/db';
import { getSessionUser } from '@/core/auth/session';

/**
 * POST /api/me/password
 *
 * Changes the current user's login password. Verifies the current
 * password against User.password_hash before writing a new bcrypt hash.
 */
export async function POST(request: Request) {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }

        const body = await request.json();
        const { current_password, new_password } = body;

        if (!current_password || !new_password) {
            return Response.json({ error: 'Current and new password are required' }, { status: 400 });
        }
        if (typeof new_password !== 'string' || new_password.length < 8) {
            return Response.json({ error: 'New password must be at least 8 characters' }, { status: 400 });
        }

        const currentValid = await bcrypt.compare(current_password, sessionUser.password_hash);
        if (!currentValid) {
            return Response.json({ error: 'Current password is incorrect' }, { status: 401 });
        }

        const newHash = await bcrypt.hash(new_password, 10);
        await prisma.user.update({
            where: { id: sessionUser.id },
            data: { password_hash: newHash },
        });

        return Response.json({ success: true });
    } catch (error) {
        console.error('Change password error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
```

(This also simplifies the route — no more email-based indirection through a second table to find the login credential; `sessionUser` already *is* the row with `password_hash` on it.)

- [ ] **Step 3: `app/api/me/recovery-email/route.ts`**

Find:
```ts
export async function DELETE() {
    try {
        const mockUserId = process.env.NEXT_PUBLIC_MOCK_USER_ID;
        if (!mockUserId) {
            return Response.json({ error: 'Mock user not configured' }, { status: 500 });
        }

        await prisma.user.update({
            where: { id: mockUserId },
            data: { recovery_email: null, recovery_email_verified: false },
        });
```
Replace with:
```ts
export async function DELETE() {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }

        await prisma.user.update({
            where: { id: sessionUser.id },
            data: { recovery_email: null, recovery_email_verified: false },
        });
```
Add the import.

- [ ] **Step 4: `app/api/me/recovery-email/request/route.ts`**

Find:
```ts
        const tenantId = process.env.NEXT_PUBLIC_MOCK_TENANT_ID;
        const mockUserId = process.env.NEXT_PUBLIC_MOCK_USER_ID;
        if (!tenantId || !mockUserId) {
            return Response.json({ error: 'Tenant/user not configured' }, { status: 500 });
        }
```
Replace with:
```ts
        const sessionUser = await getSessionUser();
        if (!sessionUser || !sessionUser.tenant_id) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const tenantId = sessionUser.tenant_id;
        const mockUserId = sessionUser.id;
```
(Keeping the local names `tenantId`/`mockUserId` here — rather than renaming every downstream reference — is deliberate: this function references them 4 more times each further down, and a pure rename-in-place is a smaller, easier-to-verify diff than touching every call site. Add the import.)

- [ ] **Step 5: `app/api/me/recovery-email/confirm/route.ts`**

Find:
```ts
export async function POST(request: Request) {
    try {
        const mockUserId = process.env.NEXT_PUBLIC_MOCK_USER_ID;
        if (!mockUserId) {
            return Response.json({ error: 'Mock user not configured' }, { status: 500 });
        }
```
Replace with:
```ts
export async function POST(request: Request) {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const mockUserId = sessionUser.id;
```
Add the import.

- [ ] **Step 6: `app/api/me/email/request-change/route.ts`**

Find:
```ts
        const tenantId = process.env.NEXT_PUBLIC_MOCK_TENANT_ID;
        const mockUserId = process.env.NEXT_PUBLIC_MOCK_USER_ID;
        if (!tenantId || !mockUserId) {
            return Response.json({ error: 'Tenant/user not configured' }, { status: 500 });
        }
```
Replace with:
```ts
        const sessionUser = await getSessionUser();
        if (!sessionUser || !sessionUser.tenant_id) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const tenantId = sessionUser.tenant_id;
        const mockUserId = sessionUser.id;
```
Add the import.

- [ ] **Step 7: `app/api/me/email/confirm-change/route.ts` — full rewrite**

This route currently updates `User.email` AND a matching `TempAuthUser` row's email atomically inside a transaction (`tx.tempAuthUser.findUnique`/`.update`). Since `TempAuthUser` is dropped in Task 1, there's no second row to keep in sync anymore — this actually simplifies the route, removing the transaction entirely. Replace the full file:

```ts
import { prisma } from '@/lib/db';
import { consumeVerificationCode } from '@/lib/verification-code';
import { getSessionUser } from '@/core/auth/session';

/**
 * POST /api/me/email/confirm-change
 *
 * Step 2: verifies the code sent to the new address, then commits the
 * email change to User.email.
 */
export async function POST(request: Request) {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }

        const body = await request.json();
        const code = typeof body.code === 'string' ? body.code.trim() : '';
        if (!code) {
            return Response.json({ error: 'Enter the verification code' }, { status: 400 });
        }

        const result = await consumeVerificationCode(sessionUser.id, 'email_change', code);
        if (!result.ok || !result.target) {
            return Response.json({ error: result.error || 'Verification failed' }, { status: result.status ?? 400 });
        }
        const newEmail = result.target;

        const user = await prisma.user.update({
            where: { id: sessionUser.id },
            data: { email: newEmail },
            select: { email: true, full_name: true },
        });

        return Response.json({ data: user });
    } catch (error) {
        console.error('Confirm email change error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
```

- [ ] **Step 8: Typecheck and commit**

Run: `npx tsc --noEmit` — expected: no new errors from these 7 files.

```bash
git add app/api/me
git commit -m "feat(auth): convert app/api/me/** to real getSessionUser()"
```

---

### Task 8: Convert `app/api/notifications/**` (3 files)

**Files:**
- Modify: `app/api/notifications/route.ts`
- Modify: `app/api/notifications/[id]/read/route.ts`
- Modify: `app/api/notifications/read-all/route.ts`

- [ ] **Step 1: `app/api/notifications/route.ts`**

Find:
```ts
export async function GET() {
    try {
        const mockUserId = process.env.NEXT_PUBLIC_MOCK_USER_ID;
        if (!mockUserId) {
            return Response.json({ error: 'Mock user not configured' }, { status: 500 });
        }
```
Replace with:
```ts
export async function GET() {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const mockUserId = sessionUser.id;
```
Add `import { getSessionUser } from '@/core/auth/session';`.

- [ ] **Step 2: `app/api/notifications/[id]/read/route.ts`**

Find:
```ts
        const mockUserId = process.env.NEXT_PUBLIC_MOCK_USER_ID;
        if (!mockUserId) {
            return Response.json({ error: 'Mock user not configured' }, { status: 500 });
        }
        const { id } = await params;
```
Replace with:
```ts
        const sessionUser = await getSessionUser();
        if (!sessionUser) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const mockUserId = sessionUser.id;
        const { id } = await params;
```
Add the import.

- [ ] **Step 3: `app/api/notifications/read-all/route.ts`**

Find:
```ts
export async function POST() {
    try {
        const mockUserId = process.env.NEXT_PUBLIC_MOCK_USER_ID;
        if (!mockUserId) {
            return Response.json({ error: 'Mock user not configured' }, { status: 500 });
        }
```
Replace with:
```ts
export async function POST() {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const mockUserId = sessionUser.id;
```
Add the import.

- [ ] **Step 4: Typecheck and commit**

Run: `npx tsc --noEmit`

```bash
git add app/api/notifications
git commit -m "feat(auth): convert app/api/notifications/** to real getSessionUser()"
```

---

### Task 9: Convert `app/api/settings/signatures/**` and `app/api/settings/whatsapp-connections/**` (4 files)

**Files:**
- Modify: `app/api/settings/signatures/route.ts` (3 functions: GET, POST, PATCH)
- Modify: `app/api/settings/signatures/[id]/route.ts` (2 functions: PATCH, DELETE)
- Modify: `app/api/settings/whatsapp-connections/route.ts` (2 functions: GET, POST)
- Modify: `app/api/settings/whatsapp-connections/[id]/route.ts` (1 function: PATCH)

- [ ] **Step 1: `app/api/settings/signatures/route.ts` — GET**

Find:
```ts
export async function GET() {
    try {
        const userId = process.env.NEXT_PUBLIC_MOCK_USER_ID;
        if (!userId) {
            return Response.json({ error: 'Mock user not configured' }, { status: 500 });
        }
```
Replace with:
```ts
export async function GET() {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const userId = sessionUser.id;
```

- [ ] **Step 2: `app/api/settings/signatures/route.ts` — POST**

Find:
```ts
export async function POST(request: Request) {
    try {
        const userId = process.env.NEXT_PUBLIC_MOCK_USER_ID;
        if (!userId) {
            return Response.json({ error: 'Mock user not configured' }, { status: 500 });
        }
```
Replace with:
```ts
export async function POST(request: Request) {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const userId = sessionUser.id;
```

- [ ] **Step 3: `app/api/settings/signatures/route.ts` — PATCH, plus the shared import**

Find:
```ts
export async function PATCH(request: Request) {
    try {
        const userId = process.env.NEXT_PUBLIC_MOCK_USER_ID;
        if (!userId) {
            return Response.json({ error: 'Mock user not configured' }, { status: 500 });
        }
```
Replace with:
```ts
export async function PATCH(request: Request) {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const userId = sessionUser.id;
```
Add `import { getSessionUser } from '@/core/auth/session';` once at the top of the file (covers all three functions).

- [ ] **Step 4: `app/api/settings/signatures/[id]/route.ts` — PATCH and DELETE**

Both functions have the identical block at their start:
```ts
        const userId = process.env.NEXT_PUBLIC_MOCK_USER_ID;
        if (!userId) {
            return Response.json({ error: 'Mock user not configured' }, { status: 500 });
        }
```
Replace both occurrences with:
```ts
        const sessionUser = await getSessionUser();
        if (!sessionUser) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const userId = sessionUser.id;
```
Add the import once at the top of the file.

- [ ] **Step 5: `app/api/settings/whatsapp-connections/route.ts` — GET (add a guard it didn't have before)**

Find:
```ts
export async function GET() {
    try {
        const tenantId = process.env.NEXT_PUBLIC_MOCK_TENANT_ID;
        const connections = await prisma.whatsAppConnection.findMany({
```
Replace with:
```ts
export async function GET() {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser || !sessionUser.tenant_id) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const tenantId = sessionUser.tenant_id;
        const connections = await prisma.whatsAppConnection.findMany({
```
(This route previously had no guard at all — a missing env var silently produced `tenant_id: undefined` in the query. Adding the 401 check here is a real behavior improvement, not just a rename.)

- [ ] **Step 6: `app/api/settings/whatsapp-connections/route.ts` — POST, plus the shared import**

Find:
```ts
export async function POST(request: Request) {
    try {
        const tenantId = process.env.NEXT_PUBLIC_MOCK_TENANT_ID;
        if (!tenantId) {
            return Response.json({ error: 'Tenant ID not configured' }, { status: 500 });
        }
```
Replace with:
```ts
export async function POST(request: Request) {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser || !sessionUser.tenant_id) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const tenantId = sessionUser.tenant_id;
```
Add `import { getSessionUser } from '@/core/auth/session';` once at the top of the file.

- [ ] **Step 7: `app/api/settings/whatsapp-connections/[id]/route.ts` — PATCH**

Find:
```ts
        const tenantId = process.env.NEXT_PUBLIC_MOCK_TENANT_ID;
        const { id } = await params;
```
Replace with:
```ts
        const sessionUser = await getSessionUser();
        if (!sessionUser || !sessionUser.tenant_id) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const tenantId = sessionUser.tenant_id;
        const { id } = await params;
```
Add the import.

- [ ] **Step 8: Typecheck and commit**

Run: `npx tsc --noEmit`

```bash
git add app/api/settings/signatures app/api/settings/whatsapp-connections
git commit -m "feat(auth): convert signatures and whatsapp-connections settings routes to real getSessionUser()"
```

---

### Task 10: Convert `app/api/emails/{route,sent,drafts,compose}.ts` (4 files — excludes `check-sla` and `ingest`, see scope summary)

**Files:**
- Modify: `app/api/emails/route.ts`
- Modify: `app/api/emails/sent/route.ts`
- Modify: `app/api/emails/drafts/route.ts`
- Modify: `app/api/emails/compose/route.ts`

- [ ] **Step 1: `app/api/emails/route.ts` (add a guard it didn't have before)**

Find:
```ts
export async function GET() {
    try {
        const data = await prisma.emailEvent.findMany({
            where: { tenant_id: process.env.NEXT_PUBLIC_MOCK_TENANT_ID },
            orderBy: { created_at: 'desc' },
        });
```
Replace with:
```ts
export async function GET() {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser || !sessionUser.tenant_id) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }

        const data = await prisma.emailEvent.findMany({
            where: { tenant_id: sessionUser.tenant_id },
            orderBy: { created_at: 'desc' },
        });
```
Add `import { getSessionUser } from '@/core/auth/session';`.

- [ ] **Step 2: `app/api/emails/sent/route.ts`**

Find:
```ts
export async function GET() {
    try {
        const tenantId = process.env.NEXT_PUBLIC_MOCK_TENANT_ID;
        if (!tenantId) {
            return Response.json({ error: 'Tenant ID not configured' }, { status: 500 });
        }
```
Replace with:
```ts
export async function GET() {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser || !sessionUser.tenant_id) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const tenantId = sessionUser.tenant_id;
```
Add the import.

- [ ] **Step 3: `app/api/emails/drafts/route.ts`**

Find:
```ts
export async function GET() {
    try {
        const tenantId = process.env.NEXT_PUBLIC_MOCK_TENANT_ID;
        if (!tenantId) {
            return Response.json({ error: 'Tenant ID not configured' }, { status: 500 });
        }
```
Replace with:
```ts
export async function GET() {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser || !sessionUser.tenant_id) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const tenantId = sessionUser.tenant_id;
```
Add the import.

- [ ] **Step 4: `app/api/emails/compose/route.ts`**

Find:
```ts
        const tenantId = process.env.NEXT_PUBLIC_MOCK_TENANT_ID;
        const userId = process.env.NEXT_PUBLIC_MOCK_USER_ID;
        if (!tenantId || !userId) {
            return Response.json({ error: 'Tenant/user not configured' }, { status: 500 });
        }
```
Replace with:
```ts
        const sessionUser = await getSessionUser();
        if (!sessionUser || !sessionUser.tenant_id) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const tenantId = sessionUser.tenant_id;
        const userId = sessionUser.id;
```
Add the import.

- [ ] **Step 5: Typecheck and commit**

Run: `npx tsc --noEmit`

```bash
git add app/api/emails/route.ts app/api/emails/sent app/api/emails/drafts app/api/emails/compose
git commit -m "feat(auth): convert emails list/sent/drafts/compose routes to real getSessionUser()"
```

---

### Task 11: Convert `app/api/escalations/**` and `app/api/work-items/**` (7 files)

**Files:**
- Modify: `app/api/escalations/route.ts`
- Modify: `app/api/escalations/actions/route.ts`
- Modify: `app/api/work-items/route.ts`
- Modify: `app/api/work-items/by-ticket/[ticketNumber]/route.ts`
- Modify: `app/api/work-items/[id]/category/route.ts`
- Modify: `app/api/work-items/[id]/messages/route.ts`
- Modify: `app/api/work-items/[id]/sla-override/route.ts`

- [ ] **Step 1: `app/api/escalations/route.ts`**

Find:
```ts
export async function GET() {
    try {
        const events = await prisma.emailEvent.findMany({
            where: { tenant_id: process.env.NEXT_PUBLIC_MOCK_TENANT_ID },
```
Replace with:
```ts
export async function GET() {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser || !sessionUser.tenant_id) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }

        const events = await prisma.emailEvent.findMany({
            where: { tenant_id: sessionUser.tenant_id },
```
Add `import { getSessionUser } from '@/core/auth/session';`.

- [ ] **Step 2: `app/api/escalations/actions/route.ts`**

Find:
```ts
export async function POST(request: Request) {
    try {
        const { action, eventId, payload } = await request.json();
        const actorUserId = process.env.NEXT_PUBLIC_MOCK_USER_ID;
```
Replace with:
```ts
export async function POST(request: Request) {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const { action, eventId, payload } = await request.json();
        const actorUserId = sessionUser.id;
```
(This route previously had no guard at all — the `actorUserId` could be `undefined` and still get written into `recordActivity`. Adding the 401 check is a real fix, not just a rename.) Add the import.

- [ ] **Step 3: `app/api/work-items/route.ts`**

Find:
```ts
export async function GET() {
    try {
        const tenantId = process.env.NEXT_PUBLIC_MOCK_TENANT_ID;
        const events = await prisma.emailEvent.findMany({
            where: { tenant_id: tenantId },
```
Replace with:
```ts
export async function GET() {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser || !sessionUser.tenant_id) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const tenantId = sessionUser.tenant_id;
        const events = await prisma.emailEvent.findMany({
            where: { tenant_id: tenantId },
```
Add the import.

- [ ] **Step 4: `app/api/work-items/by-ticket/[ticketNumber]/route.ts`**

Find:
```ts
        const { ticketNumber: raw } = await params;
        const tenantId = process.env.NEXT_PUBLIC_MOCK_TENANT_ID;
        if (!tenantId) {
            return Response.json({ error: 'Tenant ID not configured' }, { status: 500 });
        }
```
Replace with:
```ts
        const { ticketNumber: raw } = await params;
        const sessionUser = await getSessionUser();
        if (!sessionUser || !sessionUser.tenant_id) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const tenantId = sessionUser.tenant_id;
```
Add the import.

- [ ] **Step 5: `app/api/work-items/[id]/category/route.ts` — POST and DELETE**

Both functions have this identical line:
```ts
        const actorUserId = process.env.NEXT_PUBLIC_MOCK_USER_ID;
```
Replace both occurrences with:
```ts
        const sessionUser = await getSessionUser();
        if (!sessionUser) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const actorUserId = sessionUser.id;
```
(Neither function had a guard before — both now gain one, matching the pattern established across this task.) Add the import once at the top of the file.

- [ ] **Step 6: `app/api/work-items/[id]/messages/route.ts` — hoist a single session resolve, reuse it at both call sites**

Find:
```ts
        const { id } = await params;
        const tenantId = process.env.NEXT_PUBLIC_MOCK_TENANT_ID;
        if (!tenantId) {
            return Response.json({ error: 'Tenant ID not configured' }, { status: 500 });
        }
```
Replace with:
```ts
        const { id } = await params;
        const sessionUser = await getSessionUser();
        if (!sessionUser || !sessionUser.tenant_id) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const tenantId = sessionUser.tenant_id;
```
Then find the second, previously-ungrouped read further down in the same function:
```ts
            await recordActivity({
                tenantId,
                emailEventId: id,
                actorUserId: process.env.NEXT_PUBLIC_MOCK_USER_ID,
```
Replace with:
```ts
            await recordActivity({
                tenantId,
                emailEventId: id,
                actorUserId: sessionUser.id,
```
(Reusing the single `sessionUser` resolved at the top of the function, rather than a second lookup — this also fixes the pre-existing bug where this second call site had no guard of its own.) Add the import.

- [ ] **Step 7: `app/api/work-items/[id]/sla-override/route.ts` — POST and DELETE, preserving the "System" fallback**

POST currently treats a falsy `actorUserId` as "no actor, display 'System'" rather than an error (`if (actorUserId) { ...look up actorName... }`). **Preserve that fallback exactly** — this task is about session plumbing, not changing whether an anonymous SLA override is allowed; that's a separate product decision. Do NOT add a 401 guard here (deliberately different from every other file in this task).

Find (POST):
```ts
        const { id } = await params;
        const actorUserId = process.env.NEXT_PUBLIC_MOCK_USER_ID;
```
Replace with:
```ts
        const { id } = await params;
        const sessionUser = await getSessionUser();
        const actorUserId = sessionUser?.id;
```

Find (DELETE, the identical line):
```ts
        const { id } = await params;
        const actorUserId = process.env.NEXT_PUBLIC_MOCK_USER_ID;
```
Replace with:
```ts
        const { id } = await params;
        const sessionUser = await getSessionUser();
        const actorUserId = sessionUser?.id;
```
Add the import once at the top of the file. The existing `if (actorUserId) { ... }` branch in POST needs no change — `actorUserId` is still `string | undefined`, just resolved from a real session now instead of an env var.

- [ ] **Step 8: Typecheck and commit**

Run: `npx tsc --noEmit`

```bash
git add app/api/escalations app/api/work-items
git commit -m "feat(auth): convert escalations and work-items routes to real getSessionUser()"
```

---

### Task 12: Convert `app/api/{users,departments,dashboard/metrics,attachments}` (5 files)

**Files:**
- Modify: `app/api/users/route.ts`
- Modify: `app/api/users/invite/route.ts`
- Modify: `app/api/departments/route.ts`
- Modify: `app/api/dashboard/metrics/route.ts`
- Modify: `app/api/attachments/[id]/route.ts`

- [ ] **Step 1: `app/api/users/route.ts`**

Find:
```ts
export async function GET() {
    try {
        const users = await prisma.user.findMany({
            where: { tenant_id: process.env.NEXT_PUBLIC_MOCK_TENANT_ID },
```
Replace with:
```ts
export async function GET() {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser || !sessionUser.tenant_id) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }

        const users = await prisma.user.findMany({
            where: { tenant_id: sessionUser.tenant_id },
```
Add `import { getSessionUser } from '@/core/auth/session';`.

- [ ] **Step 2: `app/api/users/invite/route.ts` — session, role-value update, and drop the `TempAuthUser` upsert**

This route validates the submitted `role` against the old 3 values and creates a `TempAuthUser` row alongside the `User` inside a transaction — both need to change now that credentials live on `User` directly and role values are the new 4-tier set. Replace the full file:

```ts
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/db';
import { getSessionUser } from '@/core/auth/session';

/**
 * POST /api/users/invite
 *
 * Creates a new user + login. There's no email service configured, so
 * instead of emailing an invite link, this generates a temporary password
 * and returns it directly so an admin can share it. Does not accept
 * SUPER_ADMIN — platform-level accounts aren't created through a
 * tenant-scoped invite endpoint.
 */
export async function POST(request: Request) {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser || !sessionUser.tenant_id) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const tenantId = sessionUser.tenant_id;

        const body = await request.json();
        const { email, full_name, role, department_id } = body;

        if (!email || !full_name) {
            return Response.json(
                { error: 'Email and full name are required' },
                { status: 400 }
            );
        }

        if (!role || !['ORG_ADMIN', 'DEPT_LEAD', 'DEPT_AGENT'].includes(role)) {
            return Response.json(
                { error: 'Invalid role. Must be ORG_ADMIN, DEPT_LEAD, or DEPT_AGENT' },
                { status: 400 }
            );
        }

        const normalizedEmail = email.toLowerCase();

        const existingUser = await prisma.user.findFirst({
            where: { email: normalizedEmail, tenant_id: tenantId },
        });

        if (existingUser) {
            return Response.json(
                { error: 'A user with this email already exists in this organization' },
                { status: 409 }
            );
        }

        const temporaryPassword = crypto.randomBytes(9).toString('base64url');
        const passwordHash = await bcrypt.hash(temporaryPassword, 10);

        const newUser = await prisma.user.create({
            data: {
                email: normalizedEmail,
                full_name,
                role,
                password_hash: passwordHash,
                tenant_id: tenantId,
                department_id: department_id || null,
            },
        });

        return Response.json(
            {
                success: true,
                message: 'User created successfully',
                temporary_password: temporaryPassword,
                user: {
                    id: newUser.id,
                    email: newUser.email,
                    full_name: newUser.full_name,
                    role: newUser.role,
                    department_id: newUser.department_id,
                },
            },
            { status: 201 }
        );
    } catch (error: unknown) {
        console.error('Invite user error:', error);
        return Response.json(
            { error: 'Internal server error' },
            { status: 500 }
        );
    }
}
```

(The `prisma.$transaction` wrapper is gone too — there's only one row to create now, no need to keep two tables in sync.)

- [ ] **Step 3: `app/api/departments/route.ts`**

Find:
```ts
export async function GET() {
    try {
        const data = await prisma.department.findMany({
            where: { tenant_id: process.env.NEXT_PUBLIC_MOCK_TENANT_ID },
```
Replace with:
```ts
export async function GET() {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser || !sessionUser.tenant_id) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }

        const data = await prisma.department.findMany({
            where: { tenant_id: sessionUser.tenant_id },
```
Add the import.

- [ ] **Step 4: `app/api/dashboard/metrics/route.ts` — one resolve, three downstream uses**

Find:
```ts
export async function GET(request: Request) {
    try {
        const tenantId = process.env.NEXT_PUBLIC_MOCK_TENANT_ID;
        const { searchParams } = new URL(request.url);
```
Replace with:
```ts
export async function GET(request: Request) {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser || !sessionUser.tenant_id) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const tenantId = sessionUser.tenant_id;
        const { searchParams } = new URL(request.url);
```
(The three later references to `tenantId` in the `Promise.all` block need no further change — they already use the local variable name.) Add the import.

- [ ] **Step 5: `app/api/attachments/[id]/route.ts`**

Find:
```ts
        const { id } = await params;
        const tenantId = process.env.NEXT_PUBLIC_MOCK_TENANT_ID;
```
Replace with:
```ts
        const { id } = await params;
        const sessionUser = await getSessionUser();
        if (!sessionUser || !sessionUser.tenant_id) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const tenantId = sessionUser.tenant_id;
```
(This route previously had no guard — a missing tenantId fell through to a 404 "Attachment not found" from the ownership mismatch. A 401 here is more accurate.) Add the import.

- [ ] **Step 6: Typecheck and commit**

Run: `npx tsc --noEmit`

```bash
git add app/api/users app/api/departments "app/api/dashboard/metrics" "app/api/attachments"
git commit -m "feat(auth): convert users, departments, dashboard metrics, and attachments routes to real getSessionUser()"
```

---

### Task 13: Refactor `requireOwnedAiProviderConfig`/`requireOwnedConnection` to accept `tenantId`, update all 9 call sites, add the SUPER_ADMIN guard

**Files:**
- Modify: `lib/ai/config-access.ts`
- Modify: `lib/email-connections.ts`
- Modify: `app/api/settings/ai-providers/route.ts`
- Modify: `app/api/settings/ai-providers/[id]/route.ts`
- Modify: `app/api/settings/ai-providers/[id]/test/route.ts`
- Modify: `app/api/settings/ai-providers/[id]/activate/route.ts`
- Modify: `app/api/settings/email-connections/route.ts`
- Modify: `app/api/settings/email-connections/[id]/route.ts`
- Modify: `app/api/settings/email-connections/[id]/test/route.ts`
- Modify: `app/api/settings/email-connections/[id]/sync/route.ts`
- Modify: `app/api/settings/email-connections/[id]/folders/route.ts`
- Modify: `app/api/settings/email-connections/[id]/folders/[mappingId]/route.ts`
- Modify: `app/api/settings/email-connections/[id]/folders/discover/route.ts`

This is the one route family (`ai-providers/**`) that gets `requireRole(sessionUser.role, ['SUPER_ADMIN'])` per the design's §6 — every other file in this task only gains real session-based tenant scoping, not a role check.

- [ ] **Step 1: `lib/ai/config-access.ts` — accept `tenantId` as a parameter**

Find:
```ts
export async function requireOwnedAiProviderConfig(id: string): Promise<OwnedConfigResult> {
    const tenantId = process.env.NEXT_PUBLIC_MOCK_TENANT_ID;
    const config = await prisma.aiProviderConfig.findUnique({ where: { id } });
```
Replace with:
```ts
export async function requireOwnedAiProviderConfig(id: string, tenantId: string): Promise<OwnedConfigResult> {
    const config = await prisma.aiProviderConfig.findUnique({ where: { id } });
```

- [ ] **Step 2: `lib/email-connections.ts` — same change**

Find:
```ts
export async function requireOwnedConnection(id: string): Promise<OwnedConnectionResult> {
    const tenantId = process.env.NEXT_PUBLIC_MOCK_TENANT_ID;
    const connection = await prisma.emailConnection.findUnique({ where: { id } });
```
Replace with:
```ts
export async function requireOwnedConnection(id: string, tenantId: string): Promise<OwnedConnectionResult> {
    const connection = await prisma.emailConnection.findUnique({ where: { id } });
```

- [ ] **Step 3: `app/api/settings/ai-providers/route.ts` — session + SUPER_ADMIN guard on both GET and POST**

Add this import block at the top of the file:
```ts
import { getSessionUser } from '@/core/auth/session';
import { requireRole, ForbiddenError } from '@/core/auth/rbac';
```

Find (in `GET`):
```ts
export async function GET() {
    try {
        const tenantId = process.env.NEXT_PUBLIC_MOCK_TENANT_ID;
        const configs = await prisma.aiProviderConfig.findMany({
```
Replace with:
```ts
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
        const tenantId = sessionUser.tenant_id;
        const configs = await prisma.aiProviderConfig.findMany({
```

Find (in `POST`):
```ts
export async function POST(request: Request) {
    try {
        const tenantId = process.env.NEXT_PUBLIC_MOCK_TENANT_ID;
        if (!tenantId) {
            return Response.json({ error: 'Tenant ID not configured' }, { status: 500 });
        }
```
Replace with:
```ts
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
```

- [ ] **Step 4: `app/api/settings/ai-providers/[id]/route.ts`, `test/route.ts`, `activate/route.ts` — session, guard, updated call**

All three share the same call:
```ts
        const result = await requireOwnedAiProviderConfig(id);
```
Replace with (adding the session+guard block above it, same shape as Step 3):
```ts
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
        const result = await requireOwnedAiProviderConfig(id, sessionUser.tenant_id);
```
Add the same two imports to each of the three files.

- [ ] **Step 5: `app/api/settings/email-connections/route.ts` — session only, no role guard**

Add `import { getSessionUser } from '@/core/auth/session';` at the top of the file. **No `requireRole` here** — per the design doc §6, email connections are organization-owned, not gated to `SUPER_ADMIN`.

Find (in `GET`):
```ts
export async function GET() {
    try {
        const tenantId = process.env.NEXT_PUBLIC_MOCK_TENANT_ID;
        const connections = await prisma.emailConnection.findMany({
```
Replace with:
```ts
export async function GET() {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser || !sessionUser.tenant_id) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const tenantId = sessionUser.tenant_id;
        const connections = await prisma.emailConnection.findMany({
```

Find (in `POST`):
```ts
export async function POST(request: Request) {
    try {
        const tenantId = process.env.NEXT_PUBLIC_MOCK_TENANT_ID;
        if (!tenantId) {
            return Response.json({ error: 'Tenant ID not configured' }, { status: 500 });
        }
```
Replace with:
```ts
export async function POST(request: Request) {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser || !sessionUser.tenant_id) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const tenantId = sessionUser.tenant_id;
```

- [ ] **Step 6: The 6 `email-connections/[id]/**` call sites — session only, updated call**

`app/api/settings/email-connections/[id]/route.ts` has 3 occurrences of `requireOwnedConnection(id)` (one per exported function — GET/PATCH/DELETE, confirm exact functions by reading the file); the other 5 files (`test/route.ts`, `sync/route.ts`, `folders/route.ts`, `folders/[mappingId]/route.ts`, `folders/discover/route.ts`) each have exactly one occurrence. In every case:

Find:
```ts
        const result = await requireOwnedConnection(id);
```
or
```ts
        const ownership = await requireOwnedConnection(id);
```
Replace with (adding a session-resolve-and-401 block directly above, no role guard):
```ts
        const sessionUser = await getSessionUser();
        if (!sessionUser || !sessionUser.tenant_id) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const result = await requireOwnedConnection(id, sessionUser.tenant_id);
```
(substituting `ownership` for `result` to match whichever variable name each file already uses). Add `import { getSessionUser } from '@/core/auth/session';` to each of the 6 files.

- [ ] **Step 7: Typecheck**

Run: `npx tsc --noEmit`
Expected: clean. If any call site of `requireOwnedAiProviderConfig`/`requireOwnedConnection` was missed, TypeScript will report "Expected 2 arguments, but got 1" at that exact location — fix any such error by applying the same pattern from Step 4 or Step 6.

- [ ] **Step 8: Manual verification of the RBAC guard**

With the dev server running and logged in as the `DEPT_AGENT`-role seeded user, `curl` (or fetch from the browser devtools console, cookies included) `GET /api/settings/ai-providers` — expect `403` with the `requireRole` message. Logged in as the `SUPER_ADMIN`-role user (once one exists — see Task 1's note that no row is auto-promoted; create one via a one-off script for this test if needed), expect `200`.

- [ ] **Step 9: Commit**

```bash
git add lib/ai/config-access.ts lib/email-connections.ts app/api/settings/ai-providers app/api/settings/email-connections
git commit -m "feat(auth): add SUPER_ADMIN guard to AI provider config, real session scoping for email connections"
```

---

### Task 14: `middleware.ts` — no functional change, confirm and document why

**Files:**
- Modify: `middleware.ts` (comment only)

- [ ] **Step 1: Update the cookie-name reference and comment**

Find:
```ts
const DEMO_SESSION_COOKIE = 'demo_session';
```
This constant name and value are unchanged (Task 3 kept the cookie name `demo_session` via the new `SESSION_COOKIE` export) — middleware still only checks *presence*, not validity, by design (see design doc §4: full HMAC verification happens in `getSessionUser()`, which every protected route already calls). No functional change is needed here. Add a one-line comment above the constant clarifying this is deliberate:

```ts
// Only checks presence, not signature validity — full verification happens
// in getSessionUser() (core/auth/session.ts), which every protected route
// already calls. This is a cheap first gate, not the source of truth.
const DEMO_SESSION_COOKIE = 'demo_session';
```

- [ ] **Step 2: Commit**

```bash
git add middleware.ts
git commit -m "docs(auth): clarify middleware's cookie check is presence-only by design"
```

---

### Task 15: Document the three explicit exclusions inline (no functional change)

**Files:**
- Modify: `lib/automation.ts` (comment only, near line 146)
- Modify: `lib/ingest-email.ts` (comment only, near line 93)
- Modify: `lib/ingest-whatsapp.ts` (comment only, near lines 154, 217)
- Modify: `app/api/emails/check-sla/route.ts` (comment only)
- Modify: `app/api/emails/ingest/route.ts` (comment only)

These five files keep reading `NEXT_PUBLIC_MOCK_USER_ID`/`NEXT_PUBLIC_MOCK_TENANT_ID` after this plan lands — not an oversight, a deliberate exclusion (see the plan's scope summary). Add a short comment at each site so a future reader doesn't "fix" it into a crash.

- [ ] **Step 1: `lib/automation.ts`**

Above the line `const notifyUserId = event.assigned_user_id ?? process.env.NEXT_PUBLIC_MOCK_USER_ID;`, add:
```ts
// Deliberately NOT converted to getSessionUser() — this is a fallback
// default notification target for background-triggered ingestion, not
// "who is making this request." There is no request session here.
```

- [ ] **Step 2: `lib/ingest-email.ts`**

Same comment above the equivalent line (`const notifyUserId = assignedUserId ?? process.env.NEXT_PUBLIC_MOCK_USER_ID;`).

- [ ] **Step 3: `lib/ingest-whatsapp.ts`**

Same comment above both occurrences (lines ~154 and ~217).

- [ ] **Step 4: `app/api/emails/check-sla/route.ts`**

Above the `tenantId` line, add:
```ts
// Deliberately NOT converted to getSessionUser() — called from
// instrumentation.ts as a background sweep, never from a browser
// request. No session exists in that context.
```

- [ ] **Step 5: `app/api/emails/ingest/route.ts`**

Above the `tenantId` line, add:
```ts
// Deliberately NOT converted to getSessionUser() — confirmed via grep to
// have zero callers anywhere in this codebase as of 2026-08-21 (real IMAP
// ingestion goes through lib/imap-poll.ts directly). Likely a placeholder
// for a future inbound-mail webhook provider; wire that up with its own
// auth mechanism (e.g. a shared secret header) when it exists, don't
// assume a user session.
```

- [ ] **Step 6: Commit**

```bash
git add lib/automation.ts lib/ingest-email.ts lib/ingest-whatsapp.ts app/api/emails/check-sla app/api/emails/ingest
git commit -m "docs(auth): mark background/webhook call sites as deliberately excluded from session conversion"
```

---

### Task 16: `app/api/auth/recover/request/route.ts` — derive tenant from the found user, not env/session

**Files:**
- Modify: `app/api/auth/recover/request/route.ts`

This route is intentionally unauthenticated (public "forgot password," looks up the target by submitted email) — it has no session to resolve, and its own doc comment explains it deliberately favors honest, specific error messages over anti-enumeration hardening ("a small internal tenant with a known user list gets a debuggable recovery flow"). Following that same established philosophy for the new `SUPER_ADMIN` (`tenant_id: null`) edge case, rather than inventing a different, vaguer response shape for it.

- [ ] **Step 1: Replace the env-var read with a derive-from-lookup**

Find:
```ts
        const tenantId = process.env.NEXT_PUBLIC_MOCK_TENANT_ID;
        if (!tenantId) {
            return Response.json({ error: 'Tenant not configured' }, { status: 500 });
        }

        const body = await request.json();
        const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
        if (!email) {
            return Response.json({ error: 'Enter your login email' }, { status: 400 });
        }

        const user = await prisma.user.findUnique({ where: { email } });
        if (!user) {
            return Response.json({
                data: {
                    canProceed: false,
                    message: "This email isn't linked to a Stemlyn account. Check the address, or contact your administrator if you believe this is a mistake.",
                },
            });
        }
```
Replace with:
```ts
        const body = await request.json();
        const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
        if (!email) {
            return Response.json({ error: 'Enter your login email' }, { status: 400 });
        }

        const user = await prisma.user.findUnique({ where: { email } });
        if (!user) {
            return Response.json({
                data: {
                    canProceed: false,
                    message: "This email isn't linked to a Stemlyn account. Check the address, or contact your administrator if you believe this is a mistake.",
                },
            });
        }

        const tenantId = user.tenant_id;
        if (!tenantId) {
            // SUPER_ADMIN rows have no tenant, so no connected mailbox to
            // send a recovery email from — same specific-message philosophy
            // as the "no account" and "no recovery email" branches below.
            return Response.json({
                data: {
                    canProceed: false,
                    message: 'Platform administrator accounts cannot use self-service recovery. Contact another platform administrator.',
                },
            });
        }
```

- [ ] **Step 2: Typecheck and manual verification**

Run: `npx tsc --noEmit`

Manually trigger the recovery flow for a real seeded email and confirm `sendViaConnectedMailbox` still receives the correct tenantId (the one the target user actually belongs to).

- [ ] **Step 3: Commit**

```bash
git add "app/api/auth/recover/request/route.ts"
git commit -m "fix(auth): derive recovery email's tenantId from the looked-up user, not an env var"
```

---

### Task 17: `app/api/auth/recover/confirm/route.ts` and `app/api/users/[id]/reset-password/route.ts` — drop remaining `TempAuthUser` writes

**Files:**
- Modify: `app/api/auth/recover/confirm/route.ts`
- Modify: `app/api/users/[id]/reset-password/route.ts`

These two files were not caught by the earlier `NEXT_PUBLIC_MOCK` grep (found separately via `grep -rl "tempAuthUser"`) because they don't read the mock env vars at all — they write directly to `TempAuthUser`, which Task 1 drops. Neither needs a `getSessionUser()` call: `recover/confirm` is the unauthenticated recovery flow's final step (identifies the user by email + a one-time reset token, same pattern as Task 16's sibling route); `reset-password` is an existing admin action that already resolves its target user from the URL param, not a session — same as its own doc comment describes, unchanged behavior for this pass (no new role guard here, consistent with this plan's stated boundary in the scope summary: only the AI-provider route gets a `requireRole` check).

- [ ] **Step 1: `app/api/auth/recover/confirm/route.ts`**

Find:
```ts
        const passwordHash = await bcrypt.hash(newPassword, 10);
        await prisma.tempAuthUser.upsert({
            where: { email },
            update: { password: passwordHash },
            create: { email, password: passwordHash },
        });

        return Response.json({ data: { success: true } });
```
Replace with:
```ts
        const passwordHash = await bcrypt.hash(newPassword, 10);
        await prisma.user.update({
            where: { id: user.id },
            data: { password_hash: passwordHash },
        });

        return Response.json({ data: { success: true } });
```
(The `user` row was already looked up earlier in this same function via `prisma.user.findUnique({ where: { email } })` — reuse `user.id` rather than looking it up again by email.)

- [ ] **Step 2: `app/api/users/[id]/reset-password/route.ts`**

Find:
```ts
        const temporaryPassword = crypto.randomBytes(9).toString('base64url');
        const passwordHash = await bcrypt.hash(temporaryPassword, 10);
        const normalizedEmail = user.email.toLowerCase();

        await prisma.tempAuthUser.upsert({
            where: { email: normalizedEmail },
            update: { password: passwordHash },
            create: { email: normalizedEmail, password: passwordHash },
        });
```
Replace with:
```ts
        const temporaryPassword = crypto.randomBytes(9).toString('base64url');
        const passwordHash = await bcrypt.hash(temporaryPassword, 10);

        await prisma.user.update({
            where: { id },
            data: { password_hash: passwordHash },
        });
```
(`id` is already destructured from `params` earlier in the function; the `normalizedEmail` variable is no longer needed since the update targets the row by id directly, not by email lookup on a separate table.)

- [ ] **Step 3: Typecheck**

Run: `npx tsc --noEmit`
Expected: at this point, `npx tsc --noEmit` across the whole repo should show **zero** remaining references to `prisma.tempAuthUser` or the `TempAuthUser` type anywhere (confirm with `grep -rln "tempAuthUser\|TempAuthUser" app lib core --include="*.ts"` — expected: no output). If any file still shows up, it was missed by this plan's file inventory — stop and report it rather than guessing a fix, since an incorrect guess here touches real login credentials.

- [ ] **Step 4: Commit**

```bash
git add "app/api/auth/recover/confirm/route.ts" "app/api/users/[id]/reset-password/route.ts"
git commit -m "fix(auth): move remaining TempAuthUser writes onto User.password_hash"
```

---

### Task 18: End-to-end verification

**Files:** none new — verification only.

- [ ] **Step 1: Full test suite**

Run: `find . -name "*.test.ts" -not -path "*/node_modules/*" | xargs node --test`
Expected: all tests pass, including the new `core/auth/session-token.test.ts`, `core/auth/session.test.ts`, `core/auth/rbac.test.ts`.

- [ ] **Step 2: Typecheck and lint**

Run: `npx tsc --noEmit` — expected clean.
Run: `npx eslint core/auth app/api/auth app/api/me app/api/notifications app/api/settings app/api/emails app/api/escalations app/api/work-items app/api/users app/api/departments "app/api/dashboard/metrics" app/api/attachments components/auth/login-form.tsx middleware.ts` — expected clean.

- [ ] **Step 3: Migration sanity check on this worktree's own dev DB**

Run: `npx prisma migrate status` — expected: up to date, no pending migrations.

- [ ] **Step 4: Manual login-as-each-user pass**

With the dev server running: log in as each of the 3 migrated users (their original passwords, unchanged by the migration) and confirm `/api/me` reflects the actually-logged-in identity each time — not the same user regardless of who logged in, which was the core bug this plan fixes. Confirm logging in as the `DEPT_AGENT`-role user and hitting `/settings/ai` shows a 403-driven error state (or redirect, depending on what the settings page does with a 403 today — note whatever it actually does, this plan doesn't add page-level handling for that, only the API-level guard).

- [ ] **Step 5: Report results** — no commit for this task (verification only).
