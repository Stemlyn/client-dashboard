# Support Workspace — Design

## 1. Problem

`/support` currently renders the shared `ComingSoon` stub ("This workspace hasn't been built yet"). It's one of three sibling stubs under the "Operations" nav group (Leads, Support, Customers) — this spec covers Support only; Leads and Customers stay stubs, future work.

The page's own stub description already states the intent: *"Support case workspace, grouped by customer and issue type."* This spec makes that real.

## 2. Scope

**In scope:** a single-tenant workspace listing this tenant's Support tickets, grouped by customer, with the visual treatment already validated during design (avatar-circle customer identity, glow-dot priority indicator, translucent search/filter chips, resolved cases collapsed under a toggle).

**Explicitly out of scope, deferred to later work:**
- Role-scoped hierarchical visibility (a DEPT_LEAD seeing only their department's tickets, a SUPER_ADMIN seeing cross-tenant) — raised during design, not resolved, and depends on a separately-flagged, still-open bug (a null-`tenant_id` SUPER_ADMIN fails an auth check before role checks run). Needs its own design pass.
- Per-agent responsiveness/performance summary (message counts, unanswered-ticket age) — raised during design as a "team health" idea, not scoped or approved as a concrete feature yet.
- A real `Customer`/`Contact` entity — none exists in this schema. "Customer" here means a cluster of tickets sharing the same `from_address`, not a stored record.
- Leads and Customers workspaces (sibling stubs) — untouched.

## 3. What counts as a "Support case"

`EmailEvent.category === 'SUPPORT'` — the explicit, manually-set field (via the existing `POST/DELETE /api/work-items/:id/category` route) that already drives ticket codes like `STM-SUPP-xxxx`. Not the AI-derived `intent`, and not the adapter's derived `WorkItemSummary.type` (which defaults to `SUPPORT` for anything non-Sales/non-complaint-shaped and would over-include). A ticket with no category set at all does not appear here — it's uncategorized, not Support.

## 4. Data flow

Reuses the existing `useWorkItems()` hook (`hooks/useWorkItems.ts`) unchanged — the same `useQuery` wrapping `GET /api/work-items` that Inbox and My Work already use, with its existing 10s `refetchInterval`. No new API route. This matches the established pattern in this codebase: the list endpoint stays a dumb, unfiltered, tenant-scoped list; every page does its own filtering/grouping client-side in `useMemo`.

The Support page's own `useMemo` chain:
1. Filter the full `WorkItemSummary[]` to `category === 'SUPPORT'`.
2. Group by customer identity: key on `customerEmail` (falls back to a literal `'Unknown sender'` bucket for anything without one — mirrors how the rest of the app already handles a missing `from_address`/`from_name`).
3. Within each group, split into open vs. resolved (resolved = `status === 'RESOLVED' || status === 'CLOSED'`, matching `WorkItemStatus`'s existing values); open tickets always visible, resolved collapsed under a "+N resolved" toggle, closed by default.
4. Sort tickets within a group by most recent activity, descending.
5. Sort groups themselves by their most recent ticket's activity, descending — the customer with the newest activity surfaces first.

Clicking a ticket navigates to the existing `/email/work-items/[id]` detail page — no new detail UI. That route is already in `FULL_WIDTH_ROUTES` in `app/(dashboard)/layout.tsx`; the Support list page itself gets the normal constrained-width treatment, same as Inbox/My Work.

## 5. Visual design

This was prototyped and reacted to positively during design (an "Apple-design" pass over an initial plain layout). The approved direction, to be implemented as real components rather than static mockup HTML:

- **Page header**: title + one-line description, matching every other workspace page's header convention in this app.
- **Toolbar**: a translucent search input (filters by customer name/email, client-side) + a status filter chip (Open / All).
- **Customer groups**: each a rounded card — a header row with a generated avatar-circle (initials from `customerName`, or `?` for a missing name), the customer's name + email, and a ticket count badge; below it, one row per open ticket (title, ticket code, priority as a small glow-colored dot, and a relative timestamp), and a quiet "+N resolved" text toggle at the bottom of the card that expands to show resolved tickets inline when clicked. Priority dot colors cover all four real `Priority` values: red/critical, orange/high, blue/medium, dim/low.
- **Empty state**: matches the existing `ComingSoon`-adjacent empty-state convention used elsewhere in this app (an icon, a one-line message) — here: no Support tickets exist yet.
- **Type/spacing discipline**: real hierarchy (title down to ticket-code-sized monospace text), tight negative tracking on the page title, generous whitespace between groups — the same discipline already applied in the validated mockup.

This is new UI, not a reuse of the existing `WorkItemRow` component — `WorkItemRow` is a flatter, denser row built for Inbox/My Work's single-list layout, and doesn't fit the two-level (customer → tickets) grouped structure this page needs. The new visual components are Support-specific.

## 6. Component structure

One self-contained page file, `app/(dashboard)/support/page.tsx`, following this codebase's established convention for pages of this size (e.g. the Knowledge Base settings page): a single client component file with its own small presentational sub-components defined inline (an avatar-circle helper, a group-card component, a ticket-row component) rather than a separate `components/support/` directory — this matches how comparably-scoped pages in this app are already structured, and keeps the whole page reviewable as one unit.

## 7. Error handling

`useWorkItems()` exposes `isError` (standard React Query state) — the page must check it explicitly and show a real error message, not just fall through to the empty state. Falling through would be actively misleading: an empty array on fetch failure looks identical to "this tenant genuinely has zero Support tickets," which is a false and confusing signal, not a graceful degradation. Client-side filtering/grouping on an already-successful fetch cannot itself fail (pure array operations on data that's already typed) — only the fetch itself needs this handling.

## 8. Testing

The grouping/filtering logic (steps 1-5 in §4) is extracted as a pure function — takes `WorkItemSummary[]`, returns the grouped-and-sorted structure the page renders — so it's unit-testable with `node --test` independent of React, matching this session's established testing conventions for pure logic. The page component itself (data fetching, rendering) is not unit-tested, matching the precedent that this codebase's page-level components generally aren't (verified manually via the browser instead, same as every other settings/workspace page built this session).

## 9. Non-goals (restated for the self-review pass)

- No new database fields, no migration.
- No new API route.
- No changes to `WorkItemRow`, `useWorkItems`, or any other page that currently uses them.
- No role-based visibility scoping beyond what already exists (a logged-in user sees their tenant's data, same as every other page — no per-role filtering added by this spec).
