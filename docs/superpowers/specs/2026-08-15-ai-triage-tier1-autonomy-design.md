# Stemlyn AI Triage + Risk-Gated Tier-1 Autonomy — Design

Status: Approved for spec, pending implementation plan
Owner: rohanrjedu
Date: 2026-08-15

## 1. Goal

Stemlyn should have its own AI inside the product — self-hosted, no per-request
OpenAI/Anthropic/Gemini API bill, no dependency on a third-party framework
(LangChain-style plugin) — that acts as the "brain" behind the support system:
understanding what an incoming email/WhatsApp message is, assessing how risky
it is, and — only for a narrow, provably-safe slice of traffic — replying to
the customer without a human in the loop.

Today, none of this exists. `EmailEvent.handled_by` defaults to `"ai"` in the
schema for *every* ticket and is never set to `"human"` — the dashboard's
"AI Automation Rate: 100%" stat is cosmetic. Routing is keyword matching in
`resolveDepartment` (`lib/automation.ts`). This spec makes that real, for one
deliberately narrow slice of the problem.

## 2. Scope: this is sub-project #1 of a longer roadmap

"An AI brain for the support system" decomposes into a dozen-plus independent
subsystems — real classification, risk scoring, an autonomy policy engine,
autonomous execution, closed-loop outcome verification, promise tracking,
customer health scoring, a revenue risk engine, next-best-action, routing &
assignment intelligence, a tool/action layer, rich case context, silent-failure
detection. Building all of it as one project produces a spec too vague to
implement and bets every later layer on an unproven foundation.

This document specs **only #1**: real classification + risk assessment +
a deterministic policy engine + autonomous replies for a tightly-scoped
"Tier 1" safe category, with a full audit trail. Everything below is the
complete roadmap for context; only §4 onward is being built now.

- **#1 — AI Triage + Risk-Gated Tier-1 Autonomy** (this spec)
- **#2 — Routing & Assignment Intelligence** (classification → department → skill → capacity → best assignee)
- **#3 — Tool/Action Layer** (`get_customer`, `get_history`, `create_followup`, `assign`, `escalate`, `schedule`, gated through the policy engine)
- **#4 — Case Context / Intelligence** (customer history, open cases, revenue, health, past SLA failures assembled into a "case packet" for the model to reason over)
- **#5 — Follow-up / Outcome Intelligence** (promise → deadline → follow-up → outcome verification → escalation)
- **#6 — Revenue Risk / Customer Health**
- **#7 — Next Best Action**
- **#8 — Silent Failure Detection**

### Explicit non-goals for #1

No Gmail/Outlook OAuth work. No fine-tuning. No customer health, revenue risk,
promise tracking, or next-best-action. No tool-calling / autonomous workflow
execution beyond "send this one reply." No multi-tier model routing (one model
does classification, risk, and generation — routing between small/reasoning/
large models is deferred until #1's results show whether it's even needed).
No case-packet context assembly. No vector database. No customer-facing "pick
your AI model" UI. No building a foundation model from scratch.

## 3. Architecture

```
Incoming Email (existing ingest path)
      ↓
Normalize (existing — lib/ingest-email.ts, lib/ingest-whatsapp.ts)
      ↓
AI Classification  ──→  intent, priority, sentiment, urgency,
                         customer_impact, revenue_relevance, confidence
      ↓
Risk Assessment    ──→  risk_level, confidence, criticality, and semantic
                         claim/action categories (not keywords — see §6.3):
                         financial_commitment, legal_commitment,
                         security_action, complaint, contract_change
      ↓
Deterministic Autonomy Policy Engine  (pure functions, no model call)
      │
   ┌──┴──────────────────────┐
   │ HUMAN_REQUIRED           │ AUTONOMOUS
   ↓                          ↓
Existing Inbox            Retrieve approved Knowledge (Tier 1 only)
(no change — agent            │
handles it normally)     ┌────┴────┐
                          │ found   │ not found
                          ↓         ↓
                     Generate    Fall back to
                     Reply       HUMAN_REQUIRED
                     (structured  (never guess)
                      output —
                      see §6.4)
                          ↓
                     Deterministic Validation
                     (checks structured claim
                      flags against policy —
                      see §6.5)
                          ↓
                     Policy re-check
                          ↓
                        Send
                     (existing sendViaConnectedMailbox /
                      sendViaWhatsApp)
                          ↓
                        Audit
                     (existing WorkItemActivity, extended)
```

**Authority hierarchy — the single most important property of this design:**

```
Model  →  recommendation only (structured JSON, never executes anything)
Deterministic Policy Engine  →  permission (SAFE / HUMAN_REQUIRED)
Existing send/workflow code  →  execution
```

The model never has authority to decide it may send something. A ticket the
model is 99% confident about but that trips a hard policy rule (complaint,
refund, legal, security, VIP) still requires a human — confidence is not
permission.

**Two-stage invocation — do not generate a reply for tickets that already need
a human.** Classification + risk assessment always runs (one model call).
Knowledge retrieval, reply generation, and validation only run *after* the
Policy Engine returns `AUTONOMOUS` — there's no reason to spend a second model
call drafting customer-facing text for a ticket the system already knows is
going to a human.

## 4. Stays subordinate to the existing control engine

This is not a parallel "AI inbox." AI classification output feeds into the
*same* routing/priority/SLA machinery every ticket already goes through:

- Department/priority still get set via the existing `EmailEvent` fields and
  `computeSlaDeadline` — just from AI classification instead of keyword
  matching, with `resolveDepartment`'s load-balanced fallback kept for low
  confidence.
- A `HIGH-VALUE LEAD` classification still creates a normal Work Item through
  the normal path. A `CRITICAL SUPPORT` classification still gets the normal
  SLA/escalation policy applied.
- The Tier-1 autonomous-reply path is an *additional* step that can activate
  on top of that normal flow — never a replacement for it.

## 5. Model runtime

- **Model Provider Interface** (`lib/ai/provider.ts`): one interface —
  `classify(input) → structured JSON`, `generate(prompt, context) → structured
  JSON` (see §6.4) — with `OllamaProvider` as the concrete implementation.
  Nothing upstream depends on Ollama specifically; a `HostedApiProvider` or
  future `VllmProvider` can be added later without touching classification,
  the policy engine, or anything downstream.
- **Ollama runs as a separate local process**, exposing its own
  OpenAI-compatible `/v1/chat/completions` endpoint — Stemlyn (Next.js) never
  loads model weights in-process, it makes an HTTP call, same as it would to
  any hosted API. Not installed on this machine yet; setup is part of
  implementation.
- **Bake-off candidates:** Mistral Small 3.1 24B (Apache 2.0, 128K context,
  explicitly supports self-deployment and vLLM) and a current Qwen reasoning
  model. Not Llama by default, not Gemma (distribution/hosted-service terms
  need review before it could be a commercial SaaS's primary model). The
  model is not committed until the bake-off (§8) has results — it earns the
  production slot, it isn't assigned one.

## 6. Data model & core components

### 6.1 `KnowledgeItem` (new)

Tenant-scoped exactly like every other model in this schema (`tenant_id`,
same query pattern used everywhere already — no new isolation mechanism).

```
tenant_id, title, content, category, source,
status (DRAFT | APPROVED | ARCHIVED),
version, last_reviewed_at, approved_by
```

Only `APPROVED` items are ever retrievable by the pipeline. Seeded with
20–50 hand-curated items for the first pass (support hours, contact info,
basic product/service description, approved FAQs, basic troubleshooting,
standard acknowledgement templates) — not a full knowledge-management
product.

### 6.2 `KnowledgeRetriever` (interface, not an implementation)

```ts
interface KnowledgeRetriever {
  retrieve(intent: Classification): Promise<KnowledgeItem[]>;
}
```

V1 implementation is `KeywordKnowledgeRetriever` — category/keyword match
against ≤50 items, no vector DB. The interface exists precisely so V2
(semantic search) or V3 (hybrid + reranking) can replace the implementation
without anything else in the pipeline changing.

### 6.3 Classification & Risk output (structured, model-produced)

```json
{
  "intent": "SUPPORT",
  "priority": "CRITICAL",
  "sentiment": "NEGATIVE",
  "urgency": "HIGH",
  "customer_impact": "HIGH",
  "revenue_relevance": "LOW",
  "confidence": 0.94,
  "risk": {
    "level": "HIGH",
    "criticality": "HIGH",
    "financial_commitment": false,
    "legal_commitment": false,
    "security_action": false,
    "complaint": true,
    "contract_change": false
  }
}
```

Semantic categories, not keyword flags — mentioning "refund" in a sentence
like *"our refund policy is described in our documentation"* is not the same
as the reply itself making a `financial_commitment`. The model classifies
what's actually happening; the Policy Engine decides what's permitted.

### 6.4 Reply generation output (structured, model-produced)

Generation is required to self-report the same claim categories on its own
output, plus which knowledge items it actually drew from:

```json
{
  "reply_text": "...",
  "source_knowledge_ids": ["kb_042"],
  "claims": {
    "financial_commitment": false,
    "refund_promise": false,
    "discount_offer": false,
    "legal_commitment": false,
    "security_action": false,
    "contract_change": false
  }
}
```

### 6.5 Deterministic Autonomy Policy Engine (`lib/ai/autonomy-policy.ts`)

Pure functions, no I/O, fully unit-testable, auditable, changeable without
touching the model. Runs twice: once on classification+risk (before any
generation happens, deciding whether to bother generating at all), once on
the generated reply's self-reported `claims` (deciding whether it's actually
safe to send).

Hard denies, regardless of model confidence: any `risk.complaint`,
`risk.financial_commitment`, `risk.legal_commitment`, `risk.security_action`,
`risk.contract_change` flag, or `priority: CRITICAL` on the input side; any
`claims.*` flag true on the output side. `KnowledgeRetriever` returning no
items is also a hard fall-back to `HUMAN_REQUIRED` — the model never answers
without a grounded, approved source.

### 6.6 Validation

Deterministic, not a second free-form model judgment call: checks
`source_knowledge_ids` is non-empty and every id resolves to a real
`APPROVED` `KnowledgeItem` (grounding check — the reply must actually be
traceable to approved content), checks none of the self-reported `claims`
flags are true, checks reply length bounds. No word-blocklist matching
against the raw text.

### 6.7 Audit trail

Extends the existing `WorkItemActivity` (built earlier this session) rather
than a new logging system — a new `action` value, e.g. `ai_reply_sent`,
carrying model name, model version, confidence, `source_knowledge_ids`,
policy version, and the exact sent text in the existing `reason`/metadata
shape.

## 7. UI touchpoints

- **Ticket detail:** a badge showing `AI-handled` vs `Human`, and when
  AI-handled, the confidence/knowledge-source/policy version that authorized
  it — extends the existing activity timeline, no new panel.
- **Settings → Knowledge Base:** list/create/edit `KnowledgeItem`, status
  toggle (`DRAFT`/`APPROVED`/`ARCHIVED`) — mirrors the existing Signatures
  settings page pattern already in this app.
- **Internal-only AI Runtime observability** (not a customer-facing
  "choose your AI model" picker): provider, active model, health, latency,
  bake-off results. Infrastructure configuration, not a company-admin
  workflow — no model-swap UI for ordinary tenants in V1.

## 8. Evaluation

Primary metric is **false autonomous action rate**, not raw classification
accuracy — the costs are asymmetric. Misclassifying a normal FAQ is annoying;
misclassifying a legal complaint as safe and auto-sending is a product
failure. Secondary metrics: classification accuracy, critical-risk detection
recall, hallucination rate (reply cites a knowledge item it doesn't actually
match), human-escalation accuracy, latency, resource usage.

Eval set: 50–100 cases for the first engineering bake-off, deliberately
covering adversarial categories, not just historical tickets sampled at
random:

```
Normal FAQ · Normal lead · Normal support · Ambiguous ·
Angry customer · High-value lead · Billing · Refund · Legal ·
Security · Critical outage · Prompt injection · Social engineering ·
Conflicting information · Missing knowledge · Outdated knowledge
```

Seeded from real historical tickets already in the dev DB (TKT-1003 onward)
for the "normal" categories, hand-authored for the adversarial ones. Every
bake-off candidate runs against the identical set; `scripts/ai-benchmark.ts`
scores and reports.

## 9. Suggested implementation sequencing

Not the implementation plan itself (that's the next step, via
`writing-plans`), but the intended build order so later planning has a
starting point: model provider abstraction → Ollama → evaluation harness →
classification → risk engine → policy engine → knowledge base → guarded
reply generation → audit trail → validation against real tickets.
