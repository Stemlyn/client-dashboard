# AI Provider Plug-and-Play Layer — Design

**Status:** Approved for implementation
**Sub-project:** #1 of the Centralized Intake, Routing & SLA Operations Engine roadmap

## 1. Goal

Give the rest of the system one stable interface for "ask the AI to classify this piece of
incoming communication," with the actual model behind that interface fully swappable —
self-hosted (Ollama), cloud API (Gemini, Groq), a deterministic mock for development, or
nothing at all — without any downstream code changing. Configuration is DB-backed and
editable from a Settings page, not an env var requiring a redeploy.

This directly closes the gap from earlier in this project: Ollama was deleted mid-session
with no replacement chosen, and the AI Triage sub-project (16 tasks, fully built, never
merged) has no model to call. Building the socket first means the next time a provider
goes away, nothing downstream breaks — it falls back to a safe no-op instead.

## 2. Roadmap context (not built now)

This is #1 of a longer sequence the user has laid out:

1. **AI Provider Plug-and-Play Layer** (this spec)
2. Intake taxonomy — formalize `EmailEvent.category` into a 3-value `phase` (Leads /
   Support / General Communications), broaden `channel` beyond EMAIL/WHATSAPP
3. Classification/routing pipeline — auto-sorts intake into the right phase using #1
4. SLA/priority tiers (Low/Medium/High) with tier-specific AI behavior, using #1
5. Follow-up engine
6. Escalation engine
7. Dashboard/analytics extended across all of the above

Only #1 is being built in this pass. `lib/routing/` (the classifier and SLA engine) is
explicitly **not** created in this pass — empty stub files that don't do anything would be
the same "looks real, does nothing" pattern already flagged and fixed elsewhere in this
app today (the dashboard's fabricated KPI tiles, unbadged stub nav items). Sub-project #3
creates `lib/routing/classifier.ts` for real, when there's real classification logic to put
in it.

## 3. Architectural decision: extend `EmailEvent`, don't fork it

The original spec proposed a new `tickets` + `ticket_audit_events` table pair. This app
already has that exact concept — `EmailEvent` (backing the Inbox, Escalations view, SLA
computation, ticket numbering, and today's dashboard) plus `WorkItemActivity` as its audit
trail. A parallel `tickets` table would fork the app into two disconnected systems sharing
nothing. Confirmed with the user: extend `EmailEvent` instead, in later sub-projects (#2
onward) — not touched in this one. This sub-project's schema changes are additive and
namespaced to AI provider config only; nothing about `EmailEvent` changes here.

## 4. The `AIProvider` interface

```typescript
export interface IntakePayload {
    id: string;
    channel: 'email' | 'whatsapp' | 'form' | 'ad_lead' | 'chatbot' | 'manual';
    sender: {
        id: string;
        name?: string;
        email?: string;
        phone?: string;
    };
    content: {
        raw_text: string;
        subject?: string;
        attachments?: { filename: string; mimeType: string }[];
    };
    timestamp: string;
}

export interface ClassificationResult {
    phase: 'Leads' | 'Support' | 'General Communications';
    category: string;
    priority: 'Low' | 'Medium' | 'High';
    confidence_score: number; // 0-1
    detected_intent: string;
    entities: {
        deal_size_hint?: string;
        timeline?: string;
        urgency_reason?: string;
        [key: string]: unknown;
    };
    suggested_actions: string[];
    provider_meta: {
        provider_name: string;
        model_name?: string;
        latency_ms: number;
    };
}

export interface AIProvider {
    readonly name: string; // 'mock' | 'ollama' | 'gemini' | 'groq' | 'none'
    classify(payload: IntakePayload): Promise<ClassificationResult>;
    healthCheck(): Promise<boolean>;
}
```

**Channel list reconciled to 6 values** (`email/whatsapp/form/ad_lead/chatbot/manual`) —
the user's two spec messages used slightly different sets (5 vs 6 channels, "chat" vs
"chatbot"); the more complete second message's list is adopted since `ad_lead` (Leads-phase)
and `chatbot` (Support-phase) are distinct real sources called out explicitly in the phase
definitions, and collapsing them would lose that distinction.

**`extractEntities()` dropped** from the original spec — `ClassificationResult.entities` is
already populated by `classify()` in one model call. A second method returning the same
shape would mean either duplicating a model call for no new information, or one adapter
method silently just calling the other — removed rather than shipped as indirection with
no purpose.

## 5. Providers

All five implement `AIProvider`. Ollama/Gemini/Groq use plain `fetch()` against each
provider's REST API — no new npm dependencies, matching the constraint already established
for this project's AI work (`docs/superpowers/specs/2026-08-15-ai-triage-tier1-autonomy-design.md`).

- **MockProvider** — deterministic, no network call. Given the same `IntakePayload.content.raw_text`,
  returns the same `ClassificationResult` every time (simple keyword heuristic: "job"/"career"/"resume"
  → General Communications/HR; "price"/"demo"/"buy" → Leads; "bug"/"broken"/"refund"/"complaint" →
  Support; default → Support/General inquiry). Priority derived from a couple of urgency keywords
  ("urgent", "asap", "down"). Includes a configurable `latencyMs` (constructor option, default 200)
  that the provider `await`s before returning, so UI loading states have something real to render
  against during development.
- **OllamaProvider** — `POST {host}/api/generate` (default host `http://localhost:11434`, default
  model `llama3.1:8b`, both overridable via config), `format: "json"`, a system prompt instructing
  the model to return only a JSON object matching `ClassificationResult` (minus `provider_meta`,
  which the adapter fills in from measured latency). `healthCheck()` hits `{host}/api/tags`.
- **GeminiProvider** — `POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={apiKey}`
  (default model `gemini-1.5-flash`), `responseMimeType: "application/json"` in `generationConfig`
  for structured output. `healthCheck()` makes the same call with a trivial prompt and checks for
  a 200.
- **GroqProvider** — `POST https://api.groq.com/openai/v1/chat/completions` (OpenAI-compatible,
  default model `llama-3.1-8b-instant`, overridable), `response_format: { type: "json_object" }`.
  `healthCheck()` calls `GET https://api.groq.com/openai/v1/models` with the configured key.
- **NoOpProvider** — the safe default and fallback target. Always resolves immediately with
  `{ phase: 'General Communications', category: 'unclassified', priority: 'Medium', confidence_score: 0,
  detected_intent: 'unknown', entities: {}, suggested_actions: ['Route to a human for review'],
  provider_meta: { provider_name: 'none', latency_ms: 0 } }`. `healthCheck()` returns `false` — it
  honestly reports that no real AI is active, rather than pretending to be healthy.

**Not verified against live Ollama/Gemini/Groq instances in this pass** — no credentials
exist in this environment (same honest limitation as the mailbox IMAP work earlier: real
adapter behavior is correct-by-construction against each provider's documented API, unit
tests cover the manager/fallback logic and the Mock/NoOp providers directly, and a live
call is something to verify manually once real credentials exist).

## 6. `AIManager`

```typescript
export async function getActiveProvider(tenantId: string): Promise<AIProvider>;
export async function classifyWithFallback(tenantId: string, payload: IntakePayload): Promise<ClassificationResult>;
```

`getActiveProvider` reads the tenant's `AIProviderConfig` row where `is_active = true` fresh
from the DB on every call — no in-memory caching, so a Settings-page change takes effect on
the very next call with no invalidation logic needed. No active row → `NoOpProvider`.

`classifyWithFallback` wraps the active provider's `classify()` call in a 15-second timeout;
if it throws or times out, logs the failure and returns `NoOpProvider`'s result instead of
propagating the error — a broken or misconfigured provider degrades the ticket to "needs a
human," it never crashes the request that triggered classification.

## 7. Data model

```prisma
model AIProviderConfig {
  id                String   @id @default(uuid())
  tenant_id         String
  provider_name     String   // mock | ollama | gemini | groq | none
  encrypted_api_key String?
  api_host          String?
  model_name        String?
  is_active         Boolean  @default(false)
  created_at        DateTime @default(now())
  updated_at        DateTime @updatedAt

  tenant Tenant @relation(fields: [tenant_id], references: [id], onDelete: Cascade)

  @@unique([tenant_id, provider_name])
  @@index([tenant_id])
  @@map("ai_provider_configs")
}
```

Add `ai_provider_configs AIProviderConfig[]` to `Tenant`. One row per provider a tenant has
ever configured (so switching back to a previously-configured provider doesn't require
re-entering its key) — `@@unique([tenant_id, provider_name])` makes saving the same
provider's config again an update, matching `EmailConnection`'s own uniqueness convention.
Exactly one row may have `is_active = true` per tenant, enforced at the application layer
the same way `EmailConnection.purpose` reassignment already works in this codebase
(`prisma.$transaction`: clear `is_active` on the tenant's other rows, then set it on the
target). API keys encrypted via the existing `lib/crypto.ts` (`encryptSecret`/`decryptSecret`),
same as `EmailConnection`'s IMAP/SMTP passwords — never returned in a GET response.

## 8. Settings UI

New page at `app/(dashboard)/settings/ai/page.tsx`, linked from the settings nav (a new
"AI Provider" entry). Follows the `EmailConnection` settings page's established pattern:

- A card per configured provider (initially empty state: "No AI provider configured — the
  system falls back to manual handling for everything").
- "Add Provider" → picks Mock / Ollama / Gemini / Groq / None, then the relevant fields
  (Mock: nothing to configure; Ollama: host + model, no key; Gemini/Groq: API key + optional
  model override).
- One "Activate" action per card — activating one deactivates the rest (radio-button
  semantics, not a toggle-list), matching the one-active-provider rule in §7.
- "Test Connection" button per card, calling that provider's `healthCheck()` through a new
  API route (`POST /api/settings/ai-providers/[id]/test`), same pattern as the existing
  `/api/settings/email-connections/[id]/test`.

## 9. Testing

`node --test`, colocated `.test.ts` files, matching every other module in this codebase.

- `providers/mock.test.ts` — same input twice returns the same classification; each of the
  three phase-triggering keyword sets routes to its expected phase; `latencyMs` is honored
  (measure elapsed time, assert it's at least the configured delay).
- `providers/noop.test.ts` — fixed output every time regardless of input; `healthCheck()`
  returns `false`.
- `manager.test.ts` — `getActiveProvider` returns `NoOpProvider` when no config row exists
  and when no row has `is_active: true`; returns the correct provider type for each
  `provider_name`; `classifyWithFallback` returns the real provider's result on success, and
  falls back to `NoOpProvider`'s result (not a thrown error) when the active provider's
  `classify()` rejects or exceeds the timeout — this is the one that proves the "system
  degrades gracefully, never crashes" requirement from §1, not just the happy path.

Ollama/Gemini/Groq adapters are not live-tested (§5) — their construction (URL, headers,
body shape, response parsing) is still covered by unit tests using a mocked `fetch`, so a
malformed-response or non-200 path is verified even without a real endpoint.

## 10. Rollback

Fully additive — new table, new lib module, new settings page and API routes. Nothing
existing is modified except adding one back-relation field to `Tenant`. Revertable with
`git revert` and a down-migration dropping `ai_provider_configs`.
