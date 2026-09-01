# Prospect Identity & Cross-Channel Memory — Design (Stage 1 of the AI Receptionist roadmap)

## 1. Problem

Today, every inbound message (email or WhatsApp — both live in the same `EmailEvent` table, distinguished by `channel`) is tied only to a raw `from_address` or phone string. There is no concept of "this is the same person" across channels or across time. If a customer emails about a CCTV quote and WhatsApps a follow-up question the next week, the AI (and any human picking up the second thread) has no memory of the first conversation — it starts cold every time.

This is Stage 1 of a larger roadmap the user described (an "AI receptionist" that also handles Support/Info autonomously, routes to the right person, and escalates through a reporting hierarchy when nobody answers). Those later stages depend on this one existing first — you can't route "the right person for this returning customer's issue" or "remember what we discussed" without a durable identity to hang that history on. This spec covers Stage 1 only.

## 2. Scope

**In scope:**
- A new `Prospect` entity: one durable record per real person, matched by email and/or phone, scoped per tenant.
- Linking every inbound `EmailEvent` (any channel) to a `Prospect` at ingestion time.
- A new `ProspectConversation` record — one AI-generated summary per *completed* conversation, attached to the Prospect.
- Feeding a Prospect's past conversation summaries into reply-generation, so a new conversation (any channel) can reference prior history.
- A genuine "mark this ticket resolved" action (route + button) — a real, previously-missing prerequisite this stage needs and none of the app's later stages had either; see §5.

**Explicitly out of scope, deferred to later stages:**
- Any visible "Prospects" or "Customers" UI page — this stage is backend-only. The existing `Customers` nav stub stays a stub.
- Merging two separately-created Prospect records after the fact (e.g. discovering an email-only prospect and a phone-only prospect are the same real person). Out of scope entirely for now — a real limitation, stated plainly in §8.
- Letting the AI answer more categories of email autonomously (Stage 2 — known-fix troubleshooting complaints; Stage 3 — Info/lead-qualification). This stage does not change what the AI is *allowed* to send; it only makes what it *knows* richer.
- Employee reporting hierarchy, task-based assignment, and escalating follow-up alerts (Stage 3/4 of the roadmap) — unrelated to identity/memory, come later.
- Which AI provider is used, or any change addressing the "don't train on our data" requirement raised earlier — that's a provider-configuration decision for the user to make (e.g. self-hosted Ollama vs. a hosted API's stated no-training terms), not something this stage's code can enforce. This stage sends the same kind of data to the already-configured provider that classification/reply-generation already do today — no new exposure.

## 3. Data model

Two new tables, plus one new column on the existing `EmailEvent`:

```prisma
model Prospect {
  id         String   @id @default(uuid())
  tenant_id  String
  email      String?
  phone      String?
  name       String?
  created_at DateTime @default(now())
  updated_at DateTime @updatedAt

  tenant        Tenant                 @relation(fields: [tenant_id], references: [id], onDelete: Cascade)
  conversations ProspectConversation[]
  email_events  EmailEvent[]

  @@index([tenant_id, email])
  @@index([tenant_id, phone])
  @@map("prospects")
}

model ProspectConversation {
  id             String   @id @default(uuid())
  prospect_id    String
  email_event_id String   @unique
  channel        String   // 'EMAIL' | 'WHATSAPP' — copied from the EmailEvent at summarization time
  summary        String
  created_at     DateTime @default(now())

  prospect    Prospect   @relation(fields: [prospect_id], references: [id], onDelete: Cascade)
  email_event EmailEvent @relation(fields: [email_event_id], references: [id], onDelete: Cascade)

  @@index([prospect_id])
  @@map("prospect_conversations")
}
```

`EmailEvent` gains one new nullable field: `prospect_id String?`, with a relation to `Prospect`. Nullable because linking happens at ingestion for *new* events going forward — existing historical events are not backfilled (see §8).

`email_event_id` is `@unique` on `ProspectConversation` — each conversation gets exactly one summary, ever (matches the "summarized once, at completion" decision in §5; if a "resolved" ticket somehow gets reopened and re-resolved later, that's an accepted edge case, not handled specially here — see §8).

## 4. Identity matching, at ingestion

Both `lib/ingest-email.ts` and `lib/ingest-whatsapp.ts` already do the work of finding-or-creating the `EmailEvent` row for an inbound message. Right after that (before returning), each gets one new step: resolve the `Prospect`.

- **Email channel:** look up `Prospect` by `tenant_id` + `email` (the message's `from_address`, lowercased/trimmed for comparison). Found → link. Not found → create a new `Prospect` with just `email` set (`phone` and `name` stay null).
- **WhatsApp channel:** look up `Prospect` by `tenant_id` + `phone`, using the inbound payload's `waId` (WhatsApp's own stable per-customer identifier, digits only — already what `lib/ingest-whatsapp.ts` keys on today, no extra normalization needed). Found → link. Not found → create a new `Prospect` with `phone` set to that `waId`.
- Either way, set the new `EmailEvent.prospect_id` to the resolved/created Prospect's id.

This is deliberately simple: matching is per-channel-identifier only, independently. It does **not** attempt to extract a phone number mentioned inside an email's body, or an email address mentioned inside a WhatsApp message, to cross-link two otherwise-separate Prospects. That kind of inference is unreliable and explicitly deferred (§8) — an email-only Prospect and a phone-only Prospect for the same real human stay two separate records until a future stage adds real linking (e.g. an explicit "these are the same person" action).

If a `name` becomes available later (e.g. from an email's `From:` display name or a WhatsApp profile name) and the Prospect doesn't have one yet, it's backfilled onto the existing record — never overwritten once set, so a human-corrected name is never silently clobbered by a later, lower-quality guess.

## 5. Summary generation, at conversation completion

**New AI capability, `conversation_summarization`**, added the same way `knowledge_summarization` was added earlier: a new entry in `lib/ai/interfaces.ts`'s `AICapability` union, a new file `lib/ai/capabilities/conversation-summarization.ts` (input: the full ordered list of messages in the thread — customer messages and any sent replies, each tagged by direction; output: `{ summary: string }`), a `MockProvider` case, and `summarizeConversationWithProvider`/`summarizeConversationWithFallback` wrappers in `lib/ai/manager.ts` — identical timeout/fallback shape to every other capability in that file. The system prompt asks for a short summary of what the conversation was about and how it was left (answered, pending, escalated, etc.) — written for a future AI reply to read as context, not for a human dashboard.

**Trigger point — a real gap found and closed as part of this stage.** I looked for where a ticket actually gets marked complete today and found there isn't one, in the general sense needed here. The only path that sets `current_state: 'handled'` is `app/api/escalations/actions/route.ts`'s `false_escalation` action — which means "this shouldn't have been escalated at all," not "we successfully helped this customer." A ticket that gets a normal, successful reply just sits in `responded` state forever with no way to close it out. (A separate-looking `app/api/emails/events/[id]/resolve/route.ts` only sets a `pending_resolution` flag that nothing else in the codebase currently reads — an orphaned, incomplete flow predating this stage; not built on or fixed here.)

Per an explicit decision, this stage adds the missing piece rather than working around it:
- **New route:** `POST /api/work-items/:id/resolve` — sets `current_state: 'handled'`, records the activity (`status_changed`, matching the existing `recordActivity` convention used throughout this codebase), and is the one real "this conversation is done" signal every later stage (and this one) can rely on.
- **New UI:** a "Mark Resolved" button on the ticket detail page (`app/(dashboard)/email/work-items/[id]/page.tsx`), visible once at least one reply has gone out (i.e. `current_state` is already `responded`) — resolving a ticket nobody has answered yet isn't a meaningful action, so the button doesn't appear before that point.
- Right after that route sets `current_state: 'handled'`, if the event has a `prospect_id`, it fetches the full message history and calls `summarizeConversationWithFallback`, then creates the `ProspectConversation` row. If summarization fails (provider down/timeout), the row is skipped entirely for that conversation rather than storing an empty/garbage summary — a future conversation with that prospect simply has one fewer piece of history to draw on, which is a safe degradation, not a broken state.

The pre-existing `false_escalation` action is untouched — it still just closes out a wrongly-escalated ticket without generating a summary (there's nothing meaningful to summarize about a conversation that shouldn't have been flagged in the first place).

## 6. Feeding history back into replies

`lib/ai/capabilities/reply-generation.ts`'s `ReplyGenerationInput` gains one new optional field: `prospectHistory?: { channel: string; summary: string }[]`. When present and non-empty, `buildUserPrompt` adds a clearly-labeled section above the Knowledge block (e.g. "Past conversations with this customer:") so the model can reference prior context without confusing it for approved Knowledge Base content (it isn't reviewed/approved text — it's the AI's own prior summary, and the system prompt's existing "only answer using the approved knowledge" rule is unaffected; history informs tone and continuity, it is never itself a source the model is allowed to cite as `sourceKnowledgeIds`).

`lib/ai/run-triage-for-event.ts` (the only caller of `generateReply`/`runAiTriage` today) is updated to look up the event's `prospect_id`, fetch that Prospect's `ProspectConversation` rows (most recent first, reasonably capped — e.g. last 5 — to keep prompts bounded), and pass them through.

## 7. Error handling

- Prospect lookup/creation at ingestion is a plain, synchronous DB read+write in the existing ingestion transaction path — no new failure mode beyond "the DB write fails," which already fails the whole ingestion today and is handled the same way it already is.
- Summarization failure (§5) skips writing a `ProspectConversation` row — never a partial/garbage summary, never blocks the ticket from being marked handled (the summarization call happens *after* `current_state` is already set, so a summarization failure can't prevent the ticket from closing).
- Reply-generation with no prospect history (new prospect, or no past resolved conversations yet) behaves exactly as it does today — the new prompt section is simply omitted.

## 8. Non-goals / accepted limitations (restated)

- No cross-identifier linking (email-only and phone-only records for the same real person stay separate) — real limitation, not a bug, deferred to a future stage.
- No backfill of `prospect_id` onto historical `EmailEvent` rows that predate this stage — they simply have no linked Prospect; new activity on the same thread does not retroactively link it either (out of scope — would require re-deriving identity from old data, its own separate piece of work).
- No handling for a ticket being reopened after its one-time summary was already written (`email_event_id` is unique on `ProspectConversation`) — an accepted edge case for this stage, not expected to be common enough to design around yet.
- No Prospects/Customers UI.
- No change to autonomy policy, AI provider choice, or the training-data question — unrelated to this stage.

## 9. Testing

- Prospect matching logic (find-or-create by email/phone) is extracted as a pure-enough function (given a list of existing Prospects and an identifier, return which one matches or that none does) and unit-tested with `node --test`, separate from the actual Prisma calls — matching this codebase's established pure/thin-wrapper split (e.g. `lib/ai/manager.ts`'s `buildProvider` vs. its DB-fetching wrappers).
- `summarizeConversation` (the new capability function) is unit-tested the same way `summarizeKnowledge` was: a mock `AIProvider`, asserting shape validation and the capability string passed through.
- The reply-generation prompt-building change (prospect history section appears only when history is present, and is clearly separated from the Knowledge block) is covered by extending `reply-generation.test.ts`.
- The ingestion linking step, the new resolve route, and the summarization-on-resolve hook are integration-shaped (touch Prisma + the ingestion pipeline) and are not unit-tested, matching this codebase's existing precedent for DB-touching orchestration code — verified manually instead (send a test email, confirm a `Prospect` row is created and linked; click "Mark Resolved" on its ticket; confirm `current_state` becomes `handled`, a `ProspectConversation` row is created with a real summary, and the "Mark Resolved" button is correctly absent on a ticket that hasn't been replied to yet).
