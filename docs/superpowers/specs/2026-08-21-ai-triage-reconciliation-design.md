# AI Triage Reconciliation — Design

**Status:** Approved for implementation
**Phase:** Establish one canonical AI architecture. No Customer/Prospect identity, no AI Employees, no Revenue Continuity Engine in this pass — those come after this foundation is stable.

## 1. Current AI architecture (`main`, as of commit `58fad99`)

```
Settings UI (AiProviderConfig, DB-backed, per-tenant)
       ↓
AIManager (lib/ai/manager.ts)
  getActiveProvider(tenantId) → buildProvider(config) → AIProvider instance
  classifyWithFallback(tenantId, payload) — 15s timeout, falls back to NoOp on any failure
       ↓
AIProvider interface (lib/ai/interfaces.ts)
  classify(payload: IntakePayload): Promise<ClassificationResult>
  healthCheck(): Promise<boolean>
       ↓
5 concrete providers: Mock, NoOp, Ollama, Gemini, Groq
```

`ClassificationResult` is routing-shaped: `phase` (`Leads`/`Support`/`General Communications`), `category`, `priority`, `confidence_score`, `entities`, `suggested_actions`. Each of the three network providers (Ollama/Gemini/Groq) independently embeds its own copy of the classification system prompt and calls a shared `validateClassificationShape()` — the prompt text has already drifted between the three (Ollama's has a `(no markdown, no explanation)` parenthetical the other two dropped; otherwise byte-identical). This has zero callers anywhere in the live app — built, tested, reviewed, never wired into the ingest path. `classify()` lives directly on the `AIProvider` interface itself.

## 2. AI Triage branch architecture (`feature/ai-triage-tier1-autonomy`, 44 commits, diverged before `af7a878` — 96 commits behind current `main`)

```
Inbound event (email/WhatsApp)
       ↓
runTriageForEvent(eventId, tenantId) — constructs its own OllamaProvider directly
       ↓
runAiTriage(): classify → policy gate #1 → (if AUTONOMOUS) retrieve knowledge → generate → grounding check → policy gate #2
       ↓
ModelProvider interface (lib/ai/provider.ts)
  classify(input: ClassifyInput): Promise<Classification>
  generate(input: GenerateInput): Promise<GenerationResult>
       ↓
1 concrete provider: OllamaProvider (lib/ai/ollama-provider.ts) — calls Ollama's OpenAI-compatible /v1/chat/completions
```

`Classification` is risk-shaped: `intent` (`LEAD`/`SUPPORT`/`COMPLAINT`/`BILLING`/`GENERAL`/`OTHER`), `priority`, `sentiment`, `urgency`, `customerImpact`, `revenueRelevance`, `confidence`, and a `risk` object (`level`, `criticality`, `financialCommitment`, `legalCommitment`, `securityAction`, `complaint`, `contractChange`). A deterministic `autonomy-policy.ts` (pure, no I/O) runs twice — once on the classification (before spending a second model call), once on the generated reply's self-reported `claims` — and denies autonomy on any of 5 risk flags, any priority outside `LOW`/`MEDIUM`/`HIGH`, confidence below `0.8`, or any of 6 claim flags on the generated reply. `validate-reply.ts` separately checks the reply's `sourceKnowledgeIds` against the actually-`APPROVED` `KnowledgeItem` rows it was given and a 2000-char length cap. `run-triage-for-event.ts` sends the reply via the existing `sendViaConnectedMailbox`/`sendViaWhatsApp` and records `WorkItemActivity` — never throws, every failure mode resolves to `HUMAN_REQUIRED`.

This branch never merged `AiProviderConfig` (diverged before it existed) and has its own `KnowledgeItem` model + migration, plus 5 new columns on `EmailMessage` (`author_type`, `ai_model`, `ai_confidence`, `ai_knowledge_ids`, `ai_policy_version`) for AI-authored replies.

## 3. Exact duplication / conflicts

**No file-path collisions** — the two branches never touch the same filename. But there are real *design* collisions underneath that:

1. **Two competing model-execution interfaces.** `AIProvider.classify()` (main) and `ModelProvider.classify()`/`.generate()` (triage) both exist to "ask a model something," with completely different shapes and no relationship to each other.
2. **Two competing Ollama clients.** `lib/ai/providers/ollama.ts` (main) calls `/api/generate` (Ollama's native endpoint, `body.response`). `lib/ai/ollama-provider.ts` (triage) calls `/v1/chat/completions` (Ollama's OpenAI-compatible endpoint, `body.choices[0].message.content`). Same vendor, two different endpoints — needs picking one, not merging both.
3. **Two competing classification taxonomies, and this one does NOT get merged.** `ClassificationResult.phase` answers "which department" (routing). `Classification.intent`/`.risk` answers "is this safe to let AI reply to" (safety-gating). These are genuinely different questions serving different downstream consumers. I already reasoned through this earlier in this project and I'm keeping that conclusion: run them as two separate capability calls, not one merged shape. Reasons: (a) `ClassificationResult` is already shipped, tested, and has a live Settings page depending on its shape — reopening it for a merge buys nothing functional; (b) conflating "which department" with "is this reply-safe" would make a single capability harder to reason about and test than two focused ones; (c) two model calls on the `AUTONOMOUS`-eligible slice of traffic is not a meaningful cost difference here — the triage design's own two-stage-invocation principle already accepts a second call only when the first stage clears it.
4. **Duplicated system prompts.** All three of main's network providers carry a near-identical copy of the classification prompt directly inside the provider class. This is the exact kind of drift your correction is meant to eliminate.

## 4. Proposed canonical architecture

Your correction is right, and inspection confirms it's the cleaner shape — implementing it in full:

```
STEMLYN AI Core
       ↓
AIManager (lib/ai/manager.ts) — per-tenant provider resolution + fallback/timeout, exposes:
  classifyWithFallback(tenantId, payload) → ClassificationResult
  assessRiskWithFallback(tenantId, input) → Classification | null
  generateReplyWithFallback(tenantId, input) → GenerationResult | null
       ↓
AI Capability Services (lib/ai/capabilities/) — own prompts, schemas, validation:
  classification.ts    — the one canonical routing-classification prompt (replaces 3 drifted copies)
  risk-assessment.ts   — ported from provider.ts's buildClassifyPrompt + types.ts's validateClassification
  reply-generation.ts  — ported from provider.ts's buildGeneratePrompt + types.ts's validateGenerationResult
       ↓
AIProvider interface (lib/ai/interfaces.ts) — normalized model execution ONLY:
  execute(request: ModelExecutionRequest): Promise<string>
  healthCheck(): Promise<boolean>
       ↓
5 providers, now genuinely dumb HTTP normalizers for the 3 network ones:
  Mock, NoOp, Ollama, Gemini, Groq
```

**The `AIProvider` interface itself changes** — this is a real refactor of already-shipped code, not just new code for the merge, and I want that explicit rather than discovered mid-implementation:

```ts
export type AICapability = 'classification' | 'risk_assessment' | 'reply_generation';

export interface ModelExecutionRequest {
    capability: AICapability;
    systemPrompt: string;
    userPrompt: string;
    timeoutMs?: number;
}

export interface AIProvider {
    readonly name: string;
    execute(request: ModelExecutionRequest): Promise<string>; // raw text from the model
    healthCheck(): Promise<boolean>;
}
```

Ollama/Gemini/Groq's `execute()` does exactly what their `classify()` does today minus the prompt text and shape validation: send `systemPrompt`+`userPrompt` in their vendor's own envelope, return the raw response text unparsed. They never read `capability` — a genuine network provider has no idea what STEMLYN is asking it and shouldn't.

**One resolved wrinkle your correction doesn't fully answer on its own: Mock needs to stay business-aware to remain useful.** `MockProvider`'s entire value is deterministic, capability-realistic output with no network call — a generic "echo the prompt" mock would be strictly worse for local dev and testing than what exists today. Resolution: `capability` in the request is metadata that **only Mock and NoOp read** — Mock branches on it to run the right canned heuristic (today's keyword classifier for `classification`, a synthetic low-risk `Classification` for `risk_assessment`, a canned grounded reply for `reply_generation`); NoOp returns its safe default regardless of capability (already capability-agnostic — "route to a human" is the right answer for anything). The 5 real network providers ignore the field entirely. This keeps genuine providers dumb while keeping the test/fallback doubles realistic, without smuggling business logic back into what's supposed to be a normalized execution layer.

**Fallback semantics for the two new capabilities**, matching the triage branch's own fail-closed philosophy: `assessRiskWithFallback` returns `null` on any failure (timeout, malformed output, provider error) rather than inventing a synthetic risk result — the caller (the triage orchestrator, §6) treats `null` as an immediate `HUMAN_REQUIRED`, same conclusion as today's `try/catch` in `triage.ts`, without fabricating fake risk data to get there. `generateReplyWithFallback` likewise returns `null` on failure; `null` is already `triage.ts`'s existing "could not generate, escalate" signal.

## 5. Files that change

- `lib/ai/interfaces.ts` — `AIProvider` reduced to `execute()`/`healthCheck()`; `IntakePayload`/`ClassificationResult` stay (still a real, useful capability output shape).
- `lib/ai/providers/{mock,noop,ollama,gemini,groq}.ts` — all 5 rewritten to implement `execute()`. Ollama keeps `/api/generate` (main's version — already shipped, simpler than the triage branch's OpenAI-compatible call; §3.2's collision resolves in main's favor since consolidating on one Ollama client is required either way and this one needs no new endpoint work).
- `lib/ai/providers/validate-classification.ts` — logic moves into `lib/ai/capabilities/classification.ts`; the file itself can be deleted once nothing imports it directly.
- New: `lib/ai/capabilities/classification.ts`, `risk-assessment.ts`, `reply-generation.ts`.
- `lib/ai/manager.ts` — adds `assessRiskWithFallback`, `generateReplyWithFallback`, using the same timeout/fallback wrapper pattern `classifyWithFallback` already established.
- `lib/ai/autonomy-policy.ts`, `lib/ai/validate-reply.ts` — ported essentially unchanged (pure, no provider dependency at all — these were already correctly decoupled on the triage branch).
- `lib/ai/knowledge-retriever.ts` — ported unchanged.
- `lib/ai/triage.ts` — ported, `TriageInput.provider: ModelProvider` field removed; calls `assessRiskWithFallback`/`generateReplyWithFallback` from `AIManager` instead of a raw provider directly, so triage is provider-swappable through the same Settings-page config as everything else (today it's hardcoded to Ollama via `run-triage-for-event.ts`'s own env vars).
- `lib/ai/run-triage-for-event.ts` — ported, drops its own `OllamaProvider` construction entirely.
- `prisma/schema.prisma` — adds `KnowledgeItem` model, adds 5 nullable columns to `EmailMessage`.
- Knowledge Base settings page (existed on the triage branch) — ported and wired in; this is also the moment the "Knowledge Base" nav entry (currently a `SOON`-badged stub from the settings restructure) becomes real.
- `lib/ingest-email.ts` / `lib/ingest-whatsapp.ts` — re-apply the triage-invocation hook. These files changed since the triage branch forked (they now carry comments from the auth-unification work explaining why their `notifyUserId` fallback stays on the mock-env-var pattern) — re-diffing against current content during implementation, not blindly copying the branch's version.

## 6. Files that get retired

- `lib/ai/provider.ts` (triage branch's `ModelProvider` interface, `ClassifyInput`/`GenerateInput`/`KnowledgeForPrompt` types, `buildClassifyPrompt`/`buildGeneratePrompt`) — fully replaced; the two prompt-builder functions relocate into the new capability files, the types relocate alongside them.
- `lib/ai/ollama-provider.ts` (triage branch) — fully replaced by `lib/ai/providers/ollama.ts`'s new `execute()`.
- `lib/ai/types.ts` (triage branch) — `RiskFlags`/`Classification`/`validateClassification` relocate into `risk-assessment.ts`; `ClaimFlags`/`GenerationResult`/`validateGenerationResult` relocate into `reply-generation.ts`; the file itself retires.

## 7. Database changes

- New `KnowledgeItem` model (`tenant_id`, `title`, `content`, `category`, `source`, `status` DRAFT/APPROVED/ARCHIVED, `version`, `last_reviewed_at`, `approved_by`) — same shape as the triage branch's, generated as a fresh migration against **current** `main` history (not copied from the branch's own migration file, which predates `main`'s baseline-catchup and auth-merge migrations and would reintroduce the exact schema-drift class of bug already found and fixed twice this session).
- 5 new nullable columns on `EmailMessage` (`author_type`, `ai_model`, `ai_confidence`, `ai_knowledge_ids`, `ai_policy_version`) — same approach, fresh migration.
- No changes to `AiProviderConfig`, `User`, `Tenant`, or anything from the auth-unification work.

## 8. Migration / rebase risk

The branch is 96 commits behind `main`, including the entire auth-unification rewrite and the full `lib/ai/` plug-and-play layer landing from scratch — a literal `git rebase feature/ai-triage-tier1-autonomy` onto `main` would be fighting extensive, unrelated drift for no benefit, and risks resurrecting schema-drift patterns already found and fixed. **This reconciliation does not rebase the branch.** It works in a fresh worktree off current `main` and hand-ports the specific files listed in §5/§6 — same approach already used successfully for every other sub-project this session. The branch itself stays untouched and gets deleted once reconciliation is verified (nothing in it survives except as ported-and-adapted code on `main`).

Concrete risk: the Knowledge Base settings page, if it exists on the triage branch as a UI file, was built before this session's real-auth/RBAC work and the settings-nav restructure — it needs updating to the current `getSessionUser()` pattern and the permission-scoped nav groups, not a direct copy.

## 9. Test strategy

`node --test`, matching every other module in this codebase. Port all 6 existing test files from the triage branch (`autonomy-policy.test.ts`, `knowledge-retriever.test.ts`, `ollama-provider.test.ts` → becomes coverage for `lib/ai/providers/ollama.ts`'s new `execute()`, `triage.test.ts`, `types.test.ts` → becomes coverage split across the two new capability files' validators, `validate-reply.test.ts`), adapting import paths and, where needed, shapes to the new file locations — not rewriting their actual test logic, which is already correct.

New tests needed: `assessRiskWithFallback`/`generateReplyWithFallback` in `manager.test.ts`, matching the existing `classifyWithFallback` fallback/timeout test pattern exactly. Mock's capability-aware branching gets direct test coverage (classification/risk/reply-generation heuristics each produce a sane, deterministic result).

Full regression: all existing tests (178 as of this doc) must keep passing throughout — most will need zero changes since they don't touch `lib/ai/` at all.

## 10. Exact implementation sequence

1. Fresh worktree off current `main`.
2. Prisma: add `KnowledgeItem` + the 5 `EmailMessage` AI-audit columns as one fresh migration against current history; verify `prisma migrate diff --exit-code` shows zero drift afterward (the same check that caught the earlier schema-drift bug).
3. Rewrite `AIProvider`/`ModelExecutionRequest` in `interfaces.ts`; rewrite all 5 providers to implement `execute()` — Mock/NoOp capability-aware, the 3 network providers reduced to pure HTTP normalizers. Full regression pass here alone (existing classification behavior must be unchanged from the outside, even though the internal interface moved).
4. New `lib/ai/capabilities/classification.ts` (the one canonical prompt, replacing the 3 drifted copies); rewire `AIManager.classifyWithFallback` through it. Regression: classification still produces identical results to before the refactor.
5. New `lib/ai/capabilities/risk-assessment.ts` (ported `buildClassifyPrompt`/`validateClassification`/`RiskFlags`/`Classification`); add `AIManager.assessRiskWithFallback`.
6. New `lib/ai/capabilities/reply-generation.ts` (ported `buildGeneratePrompt`/`validateGenerationResult`/`ClaimFlags`/`GenerationResult`); add `AIManager.generateReplyWithFallback`.
7. Port `autonomy-policy.ts` + `validate-reply.ts` — pure, minimal changes expected (import paths only).
8. Port `knowledge-retriever.ts`; port and update the Knowledge Base settings page to current auth/nav conventions; remove its `SOON` badge from the settings nav.
9. Port `triage.ts` + `run-triage-for-event.ts`, rewired to call `AIManager` instead of constructing a raw `OllamaProvider`.
10. Re-apply the ingest-path hook into current `lib/ingest-email.ts`/`lib/ingest-whatsapp.ts` (careful diff, not blind copy).
11. Port all 6 test files, add the new `AIManager` fallback tests, full regression.
12. Delete `lib/ai/provider.ts` and `lib/ai/ollama-provider.ts` (triage-branch names) entirely; confirm zero remaining references anywhere.
13. Verify the full checklist from your message: `classify()`/risk assessment/reply generation all work through the canonical `AIManager`; grounding validation works; hard-deny policy works; provider switching doesn't alter business policy; Mock/NoOp/Ollama/Gemini/Groq all work; no duplicate provider path exists; every existing test still passes; no stale imports/reference paths remain; no AI Triage code bypasses `AIManager`.
14. Delete the `feature/ai-triage-tier1-autonomy` branch and its worktree once verified — nothing left to preserve there once this lands.

Explicitly not built in this pass, per your instruction: Customer/Prospect identity, cross-channel continuity, AI Employees, Revenue Continuity Engine, new routing/SLA/CRM architecture. This phase's exit criterion is one canonical AI system with three working capabilities and zero duplicate paths — nothing more.
