# Inbox Operational Intelligence Layer (P0) — Design

**Goal:** Turn the Email inbox from "list of tickets with SLA countdown" into "here's what needs to happen next" — without adding new backend infrastructure (no predictive analytics, no manager hierarchy, no email thread-merging, no new AI capability).

**Context:** Sub-project #2, following Sub-project #1 (AI Triage + Risk-Gated Tier-1 Autonomy, on branch `feature/ai-triage-tier1-autonomy`, 16 tasks complete, not yet merged to `main`). This design was scoped down hard from a 13-feature proposal after checking the codebase: no historical response-time tracking exists, escalation is single-level only (no `User.manager_id` / department hierarchy), no per-agent "opened" timestamp exists, and no revenue/lead-value field exists anywhere. The five items below are the subset confirmed buildable without new schema or new backend systems.

**Explicitly excluded from this sub-project** (per user decision): predictive "at risk" using historical response times, multi-level escalation chain (L1→L2→L3), email thread-merging/conversation-merging, revenue/lead-value signals, "Work Protection" analytics, customer context panel, Escalation Preview, AI-drafted reply approval flow. These map to the original proposal's P1/P2 items plus the newly-discovered thread-merging gap — all deferred to future sub-projects, not designed here.

---

## The five signals

All five are **computed fields**, not new stored data — added to `WorkItemSummary` (`types/work-item.ts`) and populated in `toWorkItemSummary` (`lib/work-item-adapter.ts`). No Prisma migration.

### 1. Needs Attention (queue)

A ticket qualifies when ANY of: `escalated === true`, `priority === 'CRITICAL'` or `'HIGH'`, `assigneeName` is unset (unassigned), or (once available) `aiSignal?.requiresReview === true`. This is an OR of existing/already-computed fields — no new source data.

UI: becomes the default landing filter in the sidebar (where "All conversations" is today), with a count badge. "All conversations" stays as a secondary filter option, unchanged.

### 2. At Risk (rule-based, not predictive)

A ticket is `atRisk: boolean` when: `status` is `UNOPENED` or `OPENED` (not yet `ACKNOWLEDGED`/`RESPONDED`) AND time-remaining-until `sla_deadline` is below a fixed threshold — **25% of the ticket's total SLA window remaining**, computed from `priority`'s `SLA_HOURS` entry (`lib/automation.ts`) and `sla_deadline`. Example: a MEDIUM ticket with a 24h SLA window flips to `atRisk` once under 6h remain (if still unopened).

This is explicitly a proxy for "traditional inboxes wait for breach, this warns earlier" — not a prediction. Reason string is deterministic: `"${X}h ${Y}m left, not yet opened"`.

New sidebar filter: "At Risk", placed between "Not opened yet" and "Response Deadline" per the original proposal.

### 3. Next Action (deterministic rule)

A `nextAction: { label: string; dueInMinutes: number | null } | null` field, computed by a priority-ordered rule list (first match wins):
1. `status === 'UNOPENED'` and unassigned → `{ label: 'Assign', dueInMinutes: null }`
2. `atRisk === true` → `{ label: 'Respond — at risk', dueInMinutes: <minutes to sla_deadline> }`
3. `escalated === true` → `{ label: 'Reassign or resolve escalation', dueInMinutes: null }`
4. `status === 'UNOPENED'` and assigned → `{ label: 'Open and respond', dueInMinutes: <minutes to sla_deadline> }`
5. otherwise → `null` (no action needed — ticket is in a stable state: responded, resolved, or actively being handled)

No AI call, no per-ticket LLM classification — pure rules over fields that already exist. Matches the user's own examples, which were all trigger-based, not generative.

### 4. Escalation Status (single real level, no chain)

Surface what `buildEscalation` already computes (`lib/work-item-adapter.ts:211-231`) — `currentLevel`/`totalLevels` (always 1/1 today), the single target label, and derived state (`BREACHED`/`DONE`/`ACTIVE`) — directly in the list row, not just the detail view. Rendered as one short badge: `"Escalated"` / `"Active — <assignee>"` / `"Unassigned"`. No chain visualization (no L1→L2→L3 UI), since there's only ever one level to show. When the data model later supports a real hierarchy, this becomes a natural extension point, not a rebuild.

### 5. AI Signal (where available, no fake coverage)

Reads `EmailEvent.metadata.ai_classification` (a `Json?` column already in the base schema; the `ai_classification` key is written by `lib/ai/run-triage-for-event.ts` on branch `feature/ai-triage-tier1-autonomy`, not yet on `main`). This sub-project is built against `main` directly — the `metadata` column already exists there; it will simply be empty of `ai_classification` until Sub-project #1 merges, at which point the signal activates with no further work here. That's the intended integration point, confirmed clean because `metadata` is a flexible JSON column, not a new field this sub-project owns.

`aiSignal: { label: string; detail: string } | null` — `null` whenever `metadata.ai_classification` is absent (every ticket today, and any ticket created before the AI branch merges, or any ticket the triage pipeline didn't classify — e.g. a WhatsApp threaded reply, per how `runTriageForEvent` is wired). No badge, no placeholder, no "AI: N/A" — literally nothing rendered for those rows, per the explicit instruction not to imply coverage that doesn't exist.

When present, derive one short label deterministically from the classification's existing fields (no new LLM call), checked in this order — first match wins:
- `risk.complaint === true` → `{ label: 'ESCALATION RISK', detail: 'Complaint detected' }`
- `risk.securityAction \|\| risk.legalCommitment \|\| risk.financialCommitment` → `{ label: 'REQUIRES REVIEW', detail: 'Restricted-action flag set' }` — checked before the lead-intent rule below, deliberately: a restricted-action flag (security/legal/financial) is more important to surface than a sales-urgency badge, even on an otherwise high-confidence lead.
- `intent === 'LEAD'` and `confidence >= 0.8` → `{ label: 'HIGH INTENT', detail: 'Lead — no response yet' }` (only while `status` is pre-response)
- otherwise, if `confidence >= 0.8` → `{ label: 'SAFE FOR TIER-1', detail: 'Matches approved knowledge pattern' }`
- otherwise → `null` (ambiguous classification isn't worth surfacing as a confident-sounding badge)

---

## UI changes

- **Sidebar**: add "At Risk" filter (item 2); "Needs Attention" becomes the default view with a count, "All Conversations" demoted to secondary (per original proposal item 5, kept from P0).
- **Header**: `Email` / `"N conversations need attention"` (dynamic count) replaces the static subtitle. Small counts bar above the list: `N Need Attention · N At Risk · N Escalating` (three numbers, not four — "Unassigned" is already a sidebar filter, not duplicated here). Each number is a clickable filter shortcut.
- **List row** (`components/email/work-item-row.tsx`): one additional line under the existing subject/ticket-code line, shown only when at least one signal is non-null for that row — a single-line strip combining whichever of {At Risk, Next Action, Escalation, AI Signal} apply, in that priority order, showing only the highest-priority one to avoid clutter (matches original proposal's "only one additional line, don't overload it").
- **No card redesign, no three-pane detail view, no AI draft/approve flow** — those are P1/P2, out of scope here. Existing card structure, colors, and detail page are unchanged otherwise.

## Visual polish (added after design-system review, same sub-project)

Checked current palette (zinc-950 background / emerald-500 accent) against dark-dashboard design guidance — already a strong match for a premium enterprise-dark aesthetic; no palette or typography change. Real gaps found: weak/inconsistent hover feedback, no active/press state, uneven transition timing. Fixes, scoped to polish not redesign:

- **Hover**: consistent `hover:bg-zinc-800/50` (or equivalent) across list rows, buttons, and filter items — currently inconsistent between components.
- **Active/press feedback**: subtle `active:scale-[0.98]` or opacity shift on clickable rows/buttons — currently absent, so clicks feel unacknowledged until the next screen state.
- **Transition timing**: standardize all hover/focus/state transitions to 150–200ms — currently a mix of durations and some untransitioned instant changes.
- **Icon library**: stays `lucide-react` (already used throughout the app) — not switching libraries; consistency over a generic "better" recommendation.
- **Row spacing**: verify the new signal line (above) doesn't cramp existing rows — tighten padding only if needed once the line is in place, not preemptively.

No new components, no new dependencies, no motion library — plain Tailwind transition utilities, consistent with how the rest of the app already handles hover/focus states.

## Testing

Pure functions (`isAtRisk`, `computeNextAction`, `deriveAiSignal`) get unit tests with `node --test`, same pattern as the AI-triage sub-project — deterministic inputs, no mocking needed since there's no I/O in any of these. `buildEscalation`'s existing single-level output just gets a new consumer (the list row), not new logic — no new tests needed there beyond confirming the row renders it.

## Rollback

Every change is additive to `WorkItemSummary` and the list row — no schema migration, no changes to `EmailEvent`/`EmailMessage` write paths, no changes to ingest logic. Fully revertable with `git revert`, same as Sub-project #1's discipline.
