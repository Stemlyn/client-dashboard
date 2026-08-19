# Inbox Operational Intelligence Layer (P0) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the Email inbox list from "tickets with SLA countdown" into "here's what needs to happen next" by adding five computed signals (Needs Attention, At Risk, Next Action, Escalation State, AI Signal) plus a light visual-polish pass — no new database tables, no new dependencies, no schema migration.

**Architecture:** Pure functions in a new `lib/inbox-signals.ts` compute the three genuinely-new signals (At Risk, Next Action, AI Signal) from data `toWorkItemSummary` already has in scope; Escalation State is derived from two fields (`escalated`, `assigneeName`) already on `WorkItemSummary`. All five surface as new fields on `WorkItemSummary`, consumed by the existing Inbox page's filter system and the existing row component — no new API routes, no new Prisma queries (the list endpoint already fetches every `EmailEvent` column via `findMany` with no `select` narrowing).

**Tech Stack:** Next.js 16 (App Router), TypeScript, Prisma (read-only for this plan), `node --test` for pure-function unit tests, Tailwind CSS.

---

### Task 1: `lib/inbox-signals.ts` — pure signal functions

**Files:**
- Create: `lib/inbox-signals.ts`
- Test: `lib/inbox-signals.test.ts`

This is where the three new computed signals live, as pure functions with no I/O — testable without a database or a running server. Escalation State needs no function here (it's a two-field derivation done directly in the adapter in Task 3).

- [ ] **Step 1: Write the failing tests**

```ts
// lib/inbox-signals.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isAtRisk, computeNextAction, deriveAiSignal } from './inbox-signals.ts';
import type { SlaInstance, WorkItemStatus } from '../types/work-item.ts';

function fakeSla(overrides: Partial<SlaInstance> = {}): SlaInstance {
    return {
        metric: 'RESOLUTION', label: 'Resolution',
        startedAt: '2026-08-19T00:00:00.000Z', dueAt: '2026-08-20T00:00:00.000Z',
        completedAt: null, status: 'RUNNING',
        remainingMinutes: 360, overdueMinutes: null, percentElapsed: 50,
        ...overrides,
    };
}

test('isAtRisk: true when unopened and 75%+ elapsed', () => {
    assert.equal(isAtRisk('UNOPENED', fakeSla({ percentElapsed: 75 })), true);
});

test('isAtRisk: true when opened (not yet acknowledged) and 75%+ elapsed', () => {
    assert.equal(isAtRisk('OPENED', fakeSla({ percentElapsed: 90 })), true);
});

test('isAtRisk: false when under 75% elapsed', () => {
    assert.equal(isAtRisk('UNOPENED', fakeSla({ percentElapsed: 74 })), false);
});

test('isAtRisk: false once acknowledged, even if elapsed is high', () => {
    assert.equal(isAtRisk('ACKNOWLEDGED', fakeSla({ percentElapsed: 95 })), false);
});

test('isAtRisk: false when SLA is not RUNNING (already breached/met)', () => {
    assert.equal(isAtRisk('UNOPENED', fakeSla({ status: 'BREACHED', percentElapsed: 100 })), false);
    assert.equal(isAtRisk('UNOPENED', fakeSla({ status: 'MET', percentElapsed: 100 })), false);
});

test('computeNextAction: unopened + unassigned -> Assign', () => {
    const result = computeNextAction({ status: 'UNOPENED', assigneeName: null, atRisk: false, escalated: false, remainingMinutes: 300 });
    assert.deepEqual(result, { label: 'Assign', dueInMinutes: null });
});

test('computeNextAction: at risk -> Respond, due in remaining minutes', () => {
    const result = computeNextAction({ status: 'OPENED', assigneeName: 'Rohan', atRisk: true, escalated: false, remainingMinutes: 42 });
    assert.deepEqual(result, { label: 'Respond — at risk', dueInMinutes: 42 });
});

test('computeNextAction: escalated (and not at-risk) -> Reassign or resolve escalation', () => {
    const result = computeNextAction({ status: 'ACKNOWLEDGED', assigneeName: 'Rohan', atRisk: false, escalated: true, remainingMinutes: 100 });
    assert.deepEqual(result, { label: 'Reassign or resolve escalation', dueInMinutes: null });
});

test('computeNextAction: unopened + assigned -> Open and respond', () => {
    const result = computeNextAction({ status: 'UNOPENED', assigneeName: 'Rohan', atRisk: false, escalated: false, remainingMinutes: 500 });
    assert.deepEqual(result, { label: 'Open and respond', dueInMinutes: 500 });
});

test('computeNextAction: stable ticket (responded, no risk, no escalation) -> null', () => {
    const result = computeNextAction({ status: 'RESPONDED', assigneeName: 'Rohan', atRisk: false, escalated: false, remainingMinutes: null });
    assert.equal(result, null);
});

test('computeNextAction: rule order — at-risk takes priority over plain unopened+assigned', () => {
    const result = computeNextAction({ status: 'UNOPENED', assigneeName: 'Rohan', atRisk: true, escalated: false, remainingMinutes: 10 });
    assert.deepEqual(result, { label: 'Respond — at risk', dueInMinutes: 10 });
});

test('deriveAiSignal: null when metadata has no ai_classification', () => {
    assert.equal(deriveAiSignal(null, 'UNOPENED'), null);
    assert.equal(deriveAiSignal({}, 'UNOPENED'), null);
    assert.equal(deriveAiSignal({ ai_classification: null }, 'UNOPENED'), null);
});

test('deriveAiSignal: null when ai_classification is malformed', () => {
    assert.equal(deriveAiSignal({ ai_classification: 'not an object' }, 'UNOPENED'), null);
    assert.equal(deriveAiSignal({ ai_classification: { intent: 'LEAD' } }, 'UNOPENED'), null); // missing confidence/risk
});

test('deriveAiSignal: complaint flag -> ESCALATION RISK, regardless of confidence', () => {
    const classification = { intent: 'SUPPORT', confidence: 0.4, risk: { complaint: true, securityAction: false, legalCommitment: false, financialCommitment: false } };
    assert.deepEqual(deriveAiSignal({ ai_classification: classification }, 'OPENED'), { label: 'ESCALATION RISK', detail: 'Complaint detected' });
});

test('deriveAiSignal: restricted-action flags -> REQUIRES REVIEW (checked before HIGH INTENT/SAFE)', () => {
    const classification = { intent: 'LEAD', confidence: 0.9, risk: { complaint: false, securityAction: true, legalCommitment: false, financialCommitment: false } };
    assert.deepEqual(deriveAiSignal({ ai_classification: classification }, 'UNOPENED'), { label: 'REQUIRES REVIEW', detail: 'Restricted-action flag set' });
});

test('deriveAiSignal: high-confidence LEAD pre-response -> HIGH INTENT', () => {
    const classification = { intent: 'LEAD', confidence: 0.85, risk: { complaint: false, securityAction: false, legalCommitment: false, financialCommitment: false } };
    assert.deepEqual(deriveAiSignal({ ai_classification: classification }, 'OPENED'), { label: 'HIGH INTENT', detail: 'Lead — no response yet' });
});

test('deriveAiSignal: LEAD but already responded -> not HIGH INTENT (falls through to SAFE FOR TIER-1)', () => {
    const classification = { intent: 'LEAD', confidence: 0.85, risk: { complaint: false, securityAction: false, legalCommitment: false, financialCommitment: false } };
    assert.deepEqual(deriveAiSignal({ ai_classification: classification }, 'RESPONDED'), { label: 'SAFE FOR TIER-1', detail: 'Matches approved knowledge pattern' });
});

test('deriveAiSignal: high confidence, no risk flags, not a lead -> SAFE FOR TIER-1', () => {
    const classification = { intent: 'SUPPORT', confidence: 0.95, risk: { complaint: false, securityAction: false, legalCommitment: false, financialCommitment: false } };
    assert.deepEqual(deriveAiSignal({ ai_classification: classification }, 'UNOPENED'), { label: 'SAFE FOR TIER-1', detail: 'Matches approved knowledge pattern' });
});

test('deriveAiSignal: low confidence, no risk flags -> null (ambiguous, not worth surfacing)', () => {
    const classification = { intent: 'SUPPORT', confidence: 0.5, risk: { complaint: false, securityAction: false, legalCommitment: false, financialCommitment: false } };
    assert.equal(deriveAiSignal({ ai_classification: classification }, 'UNOPENED'), null);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test lib/inbox-signals.test.ts`
Expected: FAIL — `Cannot find module './inbox-signals.ts'`

- [ ] **Step 3: Implement**

```ts
// lib/inbox-signals.ts
//
// Pure, no I/O — every signal here is a deterministic function of data the
// caller already has. Nothing in this file talks to Prisma or fetch.
import type { SlaInstance, WorkItemStatus } from '../types/work-item.ts';

const AT_RISK_THRESHOLD_PERCENT = 75;
const PRE_RESPONSE_STATUSES: WorkItemStatus[] = ['UNOPENED', 'OPENED', 'ACKNOWLEDGED'];

/**
 * "At risk" is a fixed-threshold proxy, not a prediction — Stemlyn has no
 * historical response-time data to predict from (see
 * docs/superpowers/specs/2026-08-18-inbox-operational-intelligence-design.md).
 * A ticket the agent hasn't acted on yet, with most of its SLA window gone,
 * is worth surfacing before the deadline actually breaches.
 */
export function isAtRisk(status: WorkItemStatus, sla: SlaInstance): boolean {
    if (sla.status !== 'RUNNING') return false;
    if (status !== 'UNOPENED' && status !== 'OPENED') return false;
    return sla.percentElapsed >= AT_RISK_THRESHOLD_PERCENT;
}

export interface NextAction {
    label: string;
    dueInMinutes: number | null;
}

export interface NextActionInput {
    status: WorkItemStatus;
    assigneeName: string | null;
    atRisk: boolean;
    escalated: boolean;
    remainingMinutes: number | null;
}

/**
 * Deterministic rules, not AI-generated per-ticket — first match wins.
 * Order matters: at-risk (time-critical) is checked before the generic
 * unopened+assigned case, so a ticket that's both unopened AND at-risk
 * gets the more urgent framing.
 */
export function computeNextAction(input: NextActionInput): NextAction | null {
    if (input.status === 'UNOPENED' && input.assigneeName === null) {
        return { label: 'Assign', dueInMinutes: null };
    }
    if (input.atRisk) {
        return { label: 'Respond — at risk', dueInMinutes: input.remainingMinutes };
    }
    if (input.escalated) {
        return { label: 'Reassign or resolve escalation', dueInMinutes: null };
    }
    if (input.status === 'UNOPENED') {
        return { label: 'Open and respond', dueInMinutes: input.remainingMinutes };
    }
    return null;
}

export interface AiSignal {
    label: string;
    detail: string;
}

interface RiskFlagsLike {
    complaint: boolean;
    securityAction: boolean;
    legalCommitment: boolean;
    financialCommitment: boolean;
}

interface ClassificationLike {
    intent: string;
    confidence: number;
    risk: RiskFlagsLike;
}

function isRiskFlagsLike(value: unknown): value is RiskFlagsLike {
    if (!value || typeof value !== 'object') return false;
    const r = value as Record<string, unknown>;
    return (
        typeof r.complaint === 'boolean' &&
        typeof r.securityAction === 'boolean' &&
        typeof r.legalCommitment === 'boolean' &&
        typeof r.financialCommitment === 'boolean'
    );
}

/**
 * Loose, display-only validation — unlike the AI triage policy engine's
 * runtime validators (lib/ai/types.ts on the AI-triage branch), a malformed
 * or missing classification here just means "show no badge," never a wrong
 * autonomous action. Undefined/absent metadata is the expected case for
 * every ticket until the AI-triage branch merges, and for any ticket that
 * branch's triage pipeline never classified (e.g. a WhatsApp threaded
 * reply) — never fabricate a badge for those, just return null.
 */
function parseClassification(metadata: unknown): ClassificationLike | null {
    if (!metadata || typeof metadata !== 'object') return null;
    const m = metadata as Record<string, unknown>;
    const raw = m.ai_classification;
    if (!raw || typeof raw !== 'object') return null;
    const c = raw as Record<string, unknown>;
    if (typeof c.intent !== 'string') return null;
    if (typeof c.confidence !== 'number' || !Number.isFinite(c.confidence)) return null;
    if (!isRiskFlagsLike(c.risk)) return null;
    return { intent: c.intent, confidence: c.confidence, risk: c.risk as RiskFlagsLike };
}

const HIGH_CONFIDENCE_THRESHOLD = 0.8;

/**
 * `metadata` is EmailEvent.metadata (a Json? column) exactly as it comes
 * back from Prisma — untyped at this boundary by design, since this
 * sub-project doesn't own that column's shape (see design doc's
 * "AI Signal" section on why that's the correct integration point).
 */
export function deriveAiSignal(metadata: unknown, status: WorkItemStatus): AiSignal | null {
    const classification = parseClassification(metadata);
    if (!classification) return null;

    if (classification.risk.complaint) {
        return { label: 'ESCALATION RISK', detail: 'Complaint detected' };
    }
    if (classification.risk.securityAction || classification.risk.legalCommitment || classification.risk.financialCommitment) {
        return { label: 'REQUIRES REVIEW', detail: 'Restricted-action flag set' };
    }
    if (classification.intent === 'LEAD' && classification.confidence >= HIGH_CONFIDENCE_THRESHOLD && PRE_RESPONSE_STATUSES.includes(status)) {
        return { label: 'HIGH INTENT', detail: 'Lead — no response yet' };
    }
    if (classification.confidence >= HIGH_CONFIDENCE_THRESHOLD) {
        return { label: 'SAFE FOR TIER-1', detail: 'Matches approved knowledge pattern' };
    }
    return null;
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test lib/inbox-signals.test.ts`
Expected: `# pass 18`, `# fail 0`

- [ ] **Step 5: Commit**

```bash
git add lib/inbox-signals.ts lib/inbox-signals.test.ts
git commit -m "feat(inbox): add pure signal functions (at-risk, next-action, ai-signal)"
```

---

### Task 2: Extend `WorkItemSummary` with the five signal fields

**Files:**
- Modify: `types/work-item.ts:90-121` (the `WorkItemSummary` interface)

- [ ] **Step 1: Add the new fields**

Add these five fields to `WorkItemSummary`, right before the closing `}` at line 121 (after the existing `windowRemainingMinutes: number | null;` line):

```ts
    // --- Operational intelligence layer (added 2026-08-19) ---
    // Rule-based proxy, not predictive — see lib/inbox-signals.ts.
    atRisk: boolean;
    nextAction: { label: string; dueInMinutes: number | null } | null;
    // Derived from `escalated` + `assigneeName` — mirrors buildEscalation's
    // single-level-only model (no manager/team-lead chain exists yet).
    escalationState: 'ESCALATED' | 'ACTIVE' | 'UNASSIGNED';
    // Only non-null once an AI classification exists for this ticket (see
    // lib/inbox-signals.ts's deriveAiSignal) — most tickets will have this
    // as null until the AI-triage branch merges, and that's correct, not
    // a bug: never show a signal implying classification that didn't happen.
    aiSignal: { label: string; detail: string } | null;
    // OR of: escalated, priority CRITICAL/HIGH, unassigned, atRisk, or a
    // non-null aiSignal — computed in the adapter (Task 3), not here.
    needsAttention: boolean;
```

- [ ] **Step 2: Typecheck (expected to fail — nothing produces these fields yet)**

Run: `npx tsc --noEmit`
Expected: FAIL — `lib/work-item-adapter.ts` errors that `toWorkItemSummary`'s return object is missing `atRisk`, `nextAction`, `escalationState`, `aiSignal`, `needsAttention`. This confirms the type change took effect; Task 3 fixes the error.

- [ ] **Step 3: Commit**

```bash
git add types/work-item.ts
git commit -m "feat(inbox): add operational-intelligence fields to WorkItemSummary"
```

---

### Task 3: Wire signals into `toWorkItemSummary`

**Files:**
- Modify: `lib/work-item-adapter.ts:25-53` (`RawEmailEventForAdapter` interface)
- Modify: `lib/work-item-adapter.ts:238-278` (`toWorkItemSummary` function)

This task makes Task 2's typecheck failure go away and is where the pure functions from Task 1 actually get called with real data.

- [ ] **Step 1: Add `metadata` to `RawEmailEventForAdapter`**

The interface currently has no `metadata` field at all (confirmed by reading the file — every other field the adapter reads is declared here, but `EmailEvent.metadata` isn't, because nothing has needed it until now). Add it anywhere in the interface, e.g. right after `escalation_reason: string | null;` (line 37):

```ts
    metadata: unknown;
```

No API route change is needed — `app/api/work-items/route.ts`'s `prisma.emailEvent.findMany(...)` has no `select` clause, so `metadata` already comes through on every row; this is purely a TypeScript-visibility fix so the adapter is allowed to read it.

- [ ] **Step 2: Import the new pure functions**

Add to the top of `lib/work-item-adapter.ts`, alongside the existing imports:

```ts
import { isAtRisk, computeNextAction, deriveAiSignal } from './inbox-signals';
```

(No `.ts` suffix — this file is not run via `node --test` directly, it's consumed through Next's normal bundler resolution, same as every other import in this file already.)

- [ ] **Step 3: Compute and add the five fields in `toWorkItemSummary`**

The function currently ends its returned object with `windowRemainingMinutes: ...,` then the closing `};`. Restructure the end of the function (everything from the `return {` onward) to compute the new fields first, then include them:

```ts
export function toWorkItemSummary(event: RawEmailEventForAdapter): WorkItemSummary {
    const category = isTicketCategory(event.category) ? event.category : null;
    const isWhatsApp = event.channel === 'WHATSAPP';

    const window = isWhatsApp
        ? isWithin24hWindow({
              created_at: event.created_at,
              messages: (event.messages ?? [])
                  .filter((m): m is { direction: string; created_at: Date | string } => m.created_at != null)
                  .map((m) => ({ direction: m.direction, created_at: m.created_at })),
          })
        : null;

    const status = mapStatus(event.current_state);
    const sla = buildSlaInstance(event);
    const escalated = event.current_state === 'escalated';
    const assigneeName = event.assigned_user?.full_name ?? null;
    const atRisk = isAtRisk(status, sla);
    const nextAction = computeNextAction({ status, assigneeName, atRisk, escalated, remainingMinutes: sla.remainingMinutes });
    const escalationState: WorkItemSummary['escalationState'] = escalated ? 'ESCALATED' : assigneeName ? 'ACTIVE' : 'UNASSIGNED';
    const aiSignal = deriveAiSignal(event.metadata, status);
    const priority = mapPriority(event.priority);
    const needsAttention = escalated || priority === 'CRITICAL' || priority === 'HIGH' || assigneeName === null || atRisk || aiSignal !== null;

    return {
        id: event.id,
        ticketNumber: event.ticket_number ?? null,
        category,
        ticketCode: formatTicketCode(category, event.ticket_number ?? null),
        priority,
        customerName: event.from_name || event.from_address || UNTRACKED_CUSTOMER_NAME,
        customerEmail: event.from_address ?? '',
        subject: event.subject ?? '(no subject)',
        type: inferType(event.department?.name, event.intent),
        department: event.department?.name ?? 'Unassigned',
        assigneeName,
        status,
        sla,
        escalated,
        lastActivityAt: new Date(event.updated_at).toISOString(),
        connection: event.source ?? 'email',
        hasDraft: event.messages?.some((m) => m.direction === 'DRAFT') ?? false,
        isCompose: event.source === 'compose',
        channel: isWhatsApp ? 'WHATSAPP' : 'EMAIL',
        preview: isWhatsApp ? (event.content ?? '') : null,
        withinWindow: window?.withinWindow ?? null,
        windowExpiresAt: window?.expiresAt ?? null,
        windowRemainingMinutes: window
            ? Math.max(Math.round((new Date(window.expiresAt).getTime() - Date.now()) / 60_000), 0)
            : null,
        atRisk,
        nextAction,
        escalationState,
        aiSignal,
        needsAttention,
    };
}
```

Note: `priority` and `status`/`sla`/`escalated`/`assigneeName` are now computed once into local variables and reused (previously `mapPriority(event.priority)` and `mapStatus(event.current_state)` etc. were called inline in the returned object) — this is a minimal, behavior-preserving refactor forced by needing those same values twice (once to pass into the new pure functions, once in the returned object). No output value changes.

- [ ] **Step 4: Typecheck**

Run: `npx tsc --noEmit`
Expected: clean, no errors.

- [ ] **Step 5: Run the full existing test suite to confirm nothing broke**

Run: `node --test lib/inbox-signals.test.ts`
Expected: `# pass 18`, `# fail 0` (this worktree has no other `.test.ts` files — it branched from `main`, not the AI-triage branch).

- [ ] **Step 6: Commit**

```bash
git add lib/work-item-adapter.ts
git commit -m "feat(inbox): wire operational-intelligence signals into toWorkItemSummary"
```

---

### Task 4: "Needs Attention" + "At Risk" filters on the Inbox page

**Files:**
- Modify: `app/(dashboard)/email/inbox/page.tsx:15-70` (`QuickFilter` type, `FILTER_GROUPS`, `matchesFilter`, initial `activeFilter` state)

- [ ] **Step 1: Extend the `QuickFilter` type**

Current (line 15-17):
```ts
type QuickFilter =
    | 'all' | 'my_work' | 'unassigned' | 'unopened'
    | 'sla_at_risk' | 'sla_breached' | 'escalated'
    | 'critical' | 'high' | 'medium' | 'low';
```

Change to add `needs_attention` and `at_risk`:
```ts
type QuickFilter =
    | 'needs_attention' | 'all' | 'my_work' | 'unassigned' | 'unopened'
    | 'at_risk' | 'sla_at_risk' | 'sla_breached' | 'escalated'
    | 'critical' | 'high' | 'medium' | 'low';
```

(`needs_attention` listed first since it becomes the default filter — order here doesn't affect runtime, just readability.)

- [ ] **Step 2: Add "Needs Attention" to the Queue group, "At Risk" as its own placement**

Current `FILTER_GROUPS` (lines 26-52):
```ts
const FILTER_GROUPS: FilterGroup[] = [
    {
        label: 'Queue',
        items: [
            { key: 'all', label: 'All conversations', icon: LayoutGrid },
            { key: 'my_work', label: 'Assigned to me', icon: User },
            { key: 'unassigned', label: 'Unassigned', icon: UserX },
            { key: 'unopened', label: 'Not opened yet', icon: CircleDot },
        ],
    },
    {
        label: 'Response deadline',
        items: [
            { key: 'sla_at_risk', label: 'Due soon', icon: Clock },
            { key: 'sla_breached', label: 'Deadline missed', icon: ShieldAlert },
            { key: 'escalated', label: 'Escalated', icon: AlertTriangle },
        ],
    },
    {
        label: 'Priority',
        items: [
            { key: 'critical', label: 'Critical', icon: Flame },
            { key: 'high', label: 'High', icon: ArrowUp },
            { key: 'medium', label: 'Medium', icon: Minus },
            { key: 'low', label: 'Low', icon: ArrowDown },
        ],
    },
];
```

Replace with:
```ts
const FILTER_GROUPS: FilterGroup[] = [
    {
        label: 'Queue',
        items: [
            { key: 'needs_attention', label: 'Needs Attention', icon: AlertTriangle },
            { key: 'all', label: 'All conversations', icon: LayoutGrid },
            { key: 'my_work', label: 'Assigned to me', icon: User },
            { key: 'unassigned', label: 'Unassigned', icon: UserX },
            { key: 'unopened', label: 'Not opened yet', icon: CircleDot },
            { key: 'at_risk', label: 'At Risk', icon: Flame },
        ],
    },
    {
        label: 'Response deadline',
        items: [
            { key: 'sla_at_risk', label: 'Due soon', icon: Clock },
            { key: 'sla_breached', label: 'Deadline missed', icon: ShieldAlert },
            { key: 'escalated', label: 'Escalated', icon: AlertTriangle },
        ],
    },
    {
        label: 'Priority',
        items: [
            { key: 'critical', label: 'Critical', icon: Flame },
            { key: 'high', label: 'High', icon: ArrowUp },
            { key: 'medium', label: 'Medium', icon: Minus },
            { key: 'low', label: 'Low', icon: ArrowDown },
        ],
    },
];
```

`at_risk` is placed at the end of the "Queue" group (right after "Not opened yet") rather than as its own group — it's deliberately distinct from the existing "Due soon" filter in "Response deadline" (`sla_at_risk`, which is *any* running ticket past 80% elapsed, opened or not) — `at_risk` specifically means *not yet opened/acknowledged* AND past 75% elapsed, the "hasn't been touched and time is running out" signal from the design doc. Keeping both is intentional, not duplication — don't collapse them into one filter.

- [ ] **Step 3: Add the two new cases to `matchesFilter`**

Current `matchesFilter` (lines 62-73):
```ts
function matchesFilter(item: WorkItemSummary, filter: QuickFilter): boolean {
    switch (filter) {
        case 'all': return true;
        case 'my_work': return item.assigneeName === CURRENT_USER_NAME;
        case 'unassigned': return item.assigneeName === null;
        case 'unopened': return item.status === 'UNOPENED';
        case 'sla_at_risk': return item.sla.status === 'RUNNING' && item.sla.percentElapsed >= 80;
        case 'sla_breached': return item.sla.status === 'BREACHED';
        case 'escalated': return item.escalated;
        case 'critical': return item.priority === 'CRITICAL';
        case 'high': return item.priority === 'HIGH';
        case 'medium': return item.priority === 'MEDIUM';
        case 'low': return item.priority === 'LOW';
    }
}
```

Add two cases (placement within the switch doesn't matter — TypeScript's exhaustiveness check just needs every `QuickFilter` value covered):
```ts
function matchesFilter(item: WorkItemSummary, filter: QuickFilter): boolean {
    switch (filter) {
        case 'needs_attention': return item.needsAttention;
        case 'all': return true;
        case 'my_work': return item.assigneeName === CURRENT_USER_NAME;
        case 'unassigned': return item.assigneeName === null;
        case 'unopened': return item.status === 'UNOPENED';
        case 'at_risk': return item.atRisk;
        case 'sla_at_risk': return item.sla.status === 'RUNNING' && item.sla.percentElapsed >= 80;
        case 'sla_breached': return item.sla.status === 'BREACHED';
        case 'escalated': return item.escalated;
        case 'critical': return item.priority === 'CRITICAL';
        case 'high': return item.priority === 'HIGH';
        case 'medium': return item.priority === 'MEDIUM';
        case 'low': return item.priority === 'LOW';
    }
}
```

- [ ] **Step 4: Change the default filter**

Current (in `InboxPage`, around line 82):
```ts
const [activeFilter, setActiveFilter] = useState<QuickFilter>('all');
```

Change to:
```ts
const [activeFilter, setActiveFilter] = useState<QuickFilter>('needs_attention');
```

- [ ] **Step 5: Typecheck**

Run: `npx tsc --noEmit`
Expected: clean. (The switch in `matchesFilter` has no explicit `default` case — TypeScript's control-flow exhaustiveness checking over the `QuickFilter` union is what would have caught a missed case here; confirm no error was raised, which confirms both new cases were added correctly.)

- [ ] **Step 6: Commit**

```bash
git add "app/(dashboard)/email/inbox/page.tsx"
git commit -m "feat(inbox): add Needs Attention (default) and At Risk filters"
```

---

### Task 5: Dynamic header count + signals bar

**Files:**
- Modify: `app/(dashboard)/email/inbox/page.tsx` (header block, and the `filtered` memo area)

- [ ] **Step 1: Compute a base (channel/compose-filtered, but NOT activeFilter-filtered) list for counting**

The existing `filtered` memo already applies `activeFilter` — the signals-bar counts need to be independent of whichever filter is currently active (so clicking through filters doesn't change the bar's own numbers). Add a new memo right before the existing `filtered` one:

```ts
    const baseItems = useMemo(() => {
        return items.filter((item) => {
            // Email's own inbox — WhatsApp has its own separate inbox at
            // /whatsapp/inbox now, so a WhatsApp ticket shouldn't also show
            // up here.
            if (item.channel !== 'EMAIL') return false;
            // Mail you composed isn't something a customer sent you — it
            // never belongs in the "needs my response" queue. It lives in
            // Drafts (while unsent) and Sent (once it goes out).
            if (item.isCompose) return false;
            return true;
        });
    }, [items]);

    const filtered = useMemo(() => {
        return baseItems.filter((item) => {
            if (!matchesFilter(item, activeFilter)) return false;
            if (typeFilter !== 'all' && item.type !== typeFilter) return false;
            return true;
        });
    }, [baseItems, activeFilter, typeFilter]);

    const needsAttentionCount = useMemo(() => baseItems.filter((i) => i.needsAttention).length, [baseItems]);
    const atRiskCount = useMemo(() => baseItems.filter((i) => i.atRisk).length, [baseItems]);
    const escalatingCount = useMemo(() => baseItems.filter((i) => i.escalated).length, [baseItems]);
```

This replaces the existing `filtered` memo (lines ~119-129) entirely — the old version's inline `item.channel !== 'EMAIL'` / `item.isCompose` checks (with their original explanatory comments, preserved above) move into the new `baseItems` memo instead, so they're not duplicated across `filtered` and the three count memos.

- [ ] **Step 2: Make the header subtitle dynamic**

Current header block:
```tsx
                <div className="min-w-0">
                    <h2 className="text-xl sm:text-2xl font-bold tracking-tight">Email</h2>
                    <p className="text-zinc-500 text-sm sm:text-base">Customer conversations that need your response.</p>
                </div>
```

Change to:
```tsx
                <div className="min-w-0">
                    <h2 className="text-xl sm:text-2xl font-bold tracking-tight">Email</h2>
                    <p className="text-zinc-500 text-sm sm:text-base">
                        {needsAttentionCount} conversation{needsAttentionCount === 1 ? '' : 's'} need{needsAttentionCount === 1 ? 's' : ''} attention.
                    </p>
                </div>
```

- [ ] **Step 3: Add the signals bar above the list**

Insert this directly above the `<div className="grid grid-cols-1 md:grid-cols-[220px_1fr] ...">` line (i.e. after the mobile chip-row filter block, before the main grid):

```tsx
            <div className="flex flex-wrap items-center gap-2 text-xs">
                <button
                    onClick={() => setActiveFilter('needs_attention')}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900/50 border border-zinc-800/50 text-zinc-300 hover:bg-zinc-900 hover:border-zinc-700 active:scale-[0.98] transition-colors duration-150"
                >
                    <span className="font-bold text-zinc-50">{needsAttentionCount}</span> Need Attention
                </button>
                <button
                    onClick={() => setActiveFilter('at_risk')}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900/50 border border-zinc-800/50 text-zinc-300 hover:bg-zinc-900 hover:border-zinc-700 active:scale-[0.98] transition-colors duration-150"
                >
                    <span className="font-bold text-amber-500">{atRiskCount}</span> At Risk
                </button>
                <button
                    onClick={() => setActiveFilter('escalated')}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900/50 border border-zinc-800/50 text-zinc-300 hover:bg-zinc-900 hover:border-zinc-700 active:scale-[0.98] transition-colors duration-150"
                >
                    <span className="font-bold text-rose-500">{escalatingCount}</span> Escalating
                </button>
            </div>
```

- [ ] **Step 4: Typecheck**

Run: `npx tsc --noEmit`
Expected: clean.

- [ ] **Step 5: Commit**

```bash
git add "app/(dashboard)/email/inbox/page.tsx"
git commit -m "feat(inbox): add dynamic attention count header + clickable signals bar"
```

---

### Task 6: Signal line on the list row

**Files:**
- Modify: `components/email/work-item-row.tsx`

- [ ] **Step 1: Add a helper that picks the single highest-priority signal to show**

Add this above `WorkItemRowContent` (after the existing `initials` function):

```ts
interface RowSignal {
    text: string;
    tone: 'risk' | 'action' | 'escalated' | 'ai';
}

/** Priority order: At Risk > Next Action > Escalation > AI Signal — matches
 *  the design doc exactly. Only one line is ever shown, to avoid clutter. */
function pickRowSignal(item: WorkItemSummary): RowSignal | null {
    if (item.atRisk && item.nextAction) {
        return { text: item.nextAction.label, tone: 'risk' };
    }
    if (item.nextAction) {
        return { text: item.nextAction.label, tone: 'action' };
    }
    if (item.escalationState === 'ESCALATED') {
        return { text: 'Escalated', tone: 'escalated' };
    }
    if (item.aiSignal) {
        return { text: `${item.aiSignal.label} · ${item.aiSignal.detail}`, tone: 'ai' };
    }
    return null;
}

const SIGNAL_TONE_CLASS: Record<RowSignal['tone'], string> = {
    risk: 'text-amber-500',
    action: 'text-sky-400',
    escalated: 'text-rose-500',
    ai: 'text-emerald-500',
};
```

- [ ] **Step 2: Render it in `WorkItemRowContent`**

Current middle column (inside `WorkItemRowContent`, the `<div className="flex flex-col gap-0.5 min-w-0 flex-1">` block) ends with:
```tsx
                <div className="flex items-center gap-1.5 text-xs text-zinc-600 truncate">
                    {item.ticketCode && (
                        <>
                            <span className={cn('shrink-0 font-mono', item.category ? 'text-zinc-500' : 'text-amber-600')}>
                                {item.ticketCode}
                            </span>
                            <span className="shrink-0">·</span>
                        </>
                    )}
                    <span className="shrink-0">{TYPE_LABEL[item.type]}</span>
                    <span className="shrink-0">·</span>
                    <span className="truncate">{item.assigneeName ? item.assigneeName : 'Unassigned'}</span>
                </div>
            </div>
```

Add the signal line directly after that `</div>` (still inside the `flex flex-col gap-0.5` parent, before its own closing `</div>`):

```tsx
                <div className="flex items-center gap-1.5 text-xs text-zinc-600 truncate">
                    {item.ticketCode && (
                        <>
                            <span className={cn('shrink-0 font-mono', item.category ? 'text-zinc-500' : 'text-amber-600')}>
                                {item.ticketCode}
                            </span>
                            <span className="shrink-0">·</span>
                        </>
                    )}
                    <span className="shrink-0">{TYPE_LABEL[item.type]}</span>
                    <span className="shrink-0">·</span>
                    <span className="truncate">{item.assigneeName ? item.assigneeName : 'Unassigned'}</span>
                </div>
                {rowSignal && (
                    <span className={cn('text-[11px] font-medium truncate', SIGNAL_TONE_CLASS[rowSignal.tone])}>
                        {rowSignal.text}
                    </span>
                )}
            </div>
```

And add the computed value near the top of `WorkItemRowContent`, right after the function signature:

```tsx
export function WorkItemRowContent({ item }: { item: WorkItemSummary }) {
    const rowSignal = pickRowSignal(item);
    return (
```

- [ ] **Step 3: Typecheck**

Run: `npx tsc --noEmit`
Expected: clean.

- [ ] **Step 4: Commit**

```bash
git add components/email/work-item-row.tsx
git commit -m "feat(inbox): show highest-priority signal line on each row"
```

---

### Task 7: Visual polish — hover/active/transition consistency

**Files:**
- Modify: `components/email/work-item-row.tsx`
- Modify: `app/(dashboard)/email/inbox/page.tsx`

Per the design doc's polish section: current palette stays as-is (already validated against dark-dashboard guidance), `lucide-react` stays as the icon library. This task only touches hover/active/transition-duration consistency — nothing else.

- [ ] **Step 1: Add active/press feedback and explicit transition duration to the row container**

Current row container class (in `WorkItemRowContent`):
```tsx
            className={cn(
                'flex items-center gap-4 px-4 py-3.5 rounded-xl border transition-colors',
                item.escalated
                    ? 'border-rose-500/30 bg-rose-500/5 hover:bg-rose-500/10'
                    : 'border-zinc-800/50 bg-zinc-900/30 hover:bg-zinc-900/60'
            )}
```

Change to add `duration-150` and an `active:` state:
```tsx
            className={cn(
                'flex items-center gap-4 px-4 py-3.5 rounded-xl border transition-colors duration-150 active:scale-[0.99]',
                item.escalated
                    ? 'border-rose-500/30 bg-rose-500/5 hover:bg-rose-500/10'
                    : 'border-zinc-800/50 bg-zinc-900/30 hover:bg-zinc-900/60'
            )}
```

- [ ] **Step 2: Add active state to the sidebar filter buttons**

There are two filter-button blocks in `app/(dashboard)/email/inbox/page.tsx` — the mobile chip row and the desktop sidebar list. Both currently use `transition-colors` with no explicit duration and no `active:` state. In the mobile chip row, change:
```tsx
                        className={cn(
                            'flex items-center gap-1.5 text-left px-3 py-1.5 rounded-lg text-xs whitespace-nowrap shrink-0 transition-colors',
                            activeFilter === f.key
                                ? 'bg-zinc-50 text-zinc-950 font-medium'
                                : 'text-zinc-400 bg-zinc-900/50 border border-zinc-800/50'
                        )}
```
to:
```tsx
                        className={cn(
                            'flex items-center gap-1.5 text-left px-3 py-1.5 rounded-lg text-xs whitespace-nowrap shrink-0 transition-colors duration-150 active:scale-[0.97]',
                            activeFilter === f.key
                                ? 'bg-zinc-50 text-zinc-950 font-medium'
                                : 'text-zinc-400 bg-zinc-900/50 border border-zinc-800/50'
                        )}
```

In the desktop sidebar list, change:
```tsx
                                    className={cn(
                                        'flex items-center gap-2.5 text-left px-3 py-1.5 rounded-lg text-sm transition-colors',
                                        activeFilter === f.key
                                            ? 'bg-zinc-50 text-zinc-950 font-medium'
                                            : 'text-zinc-400 hover:text-zinc-50 hover:bg-zinc-800/50'
                                    )}
```
to:
```tsx
                                    className={cn(
                                        'flex items-center gap-2.5 text-left px-3 py-1.5 rounded-lg text-sm transition-colors duration-150 active:scale-[0.97]',
                                        activeFilter === f.key
                                            ? 'bg-zinc-50 text-zinc-950 font-medium'
                                            : 'text-zinc-400 hover:text-zinc-50 hover:bg-zinc-800/50'
                                    )}
```

- [ ] **Step 3: Add active state to the Compose button**

Current:
```tsx
                        className="flex items-center gap-2 px-3 sm:px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-black font-bold text-sm transition-colors shrink-0"
```
Change to:
```tsx
                        className="flex items-center gap-2 px-3 sm:px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 active:scale-[0.97] text-black font-bold text-sm transition-colors duration-150 shrink-0"
```

- [ ] **Step 4: Typecheck**

Run: `npx tsc --noEmit`
Expected: clean (this task is Tailwind class strings only — no logic change).

- [ ] **Step 5: Commit**

```bash
git add components/email/work-item-row.tsx "app/(dashboard)/email/inbox/page.tsx"
git commit -m "style(inbox): consistent hover/active feedback and transition timing"
```

---

### Task 8: End-to-end manual verification

**Files:** none new — verification only.

- [ ] **Step 1: Run the full test suite**

Run: `node --test lib/inbox-signals.test.ts`
Expected: `# pass 18`, `# fail 0`.

- [ ] **Step 2: Typecheck**

Run: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 3: Lint**

Run: `npx eslint lib/inbox-signals.ts lib/inbox-signals.test.ts components/email/work-item-row.tsx "app/(dashboard)/email/inbox/page.tsx"`
Expected: no new errors (fix any that appear — this branch's own new/modified files only, not pre-existing repo-wide warnings).

- [ ] **Step 4: Manual browser pass**

Start the dev server against this worktree. Confirm:
- Inbox defaults to "Needs Attention" filter on load, with a non-zero count in the header subtitle matching the sidebar's badge-less count (sanity check — no separate count badge was added to the sidebar item itself, only the header subtitle and the signals bar, per the plan above).
- Clicking each of the three signals-bar buttons (Need Attention / At Risk / Escalating) switches `activeFilter` and changes the visible list accordingly.
- "At Risk" appears as its own filter in the Queue group, distinct from "Due soon" in Response Deadline.
- A ticket with `nextAction` set shows exactly one signal line under its ticket-code/assignee row — never more than one line, matching "only one additional line, don't overload it."
- Every row still opens its detail page on click (existing `WorkItemRow` → `Link` behavior untouched).
- Hover and active/press states are visibly present and consistent across rows, sidebar filters, and the Compose button.
- No AI signal appears anywhere (expected — the AI-triage branch hasn't merged yet, so no `EmailEvent.metadata.ai_classification` exists in this dev database; this is the correct "no fake coverage" behavior from the design doc, not a bug to chase).

- [ ] **Step 5: Report results** — no commit for this task (verification only, not a code change).
