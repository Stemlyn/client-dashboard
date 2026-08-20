# AI Provider Plug-and-Play Layer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One stable `AIProvider` interface for classification, with five swappable implementations (Mock, Ollama, Gemini, Groq, NoOp) behind a DB-backed, Settings-UI-editable config — so a broken or unconfigured provider degrades to "route to a human" instead of crashing anything downstream.

**Architecture:** Pure decision logic (`buildProvider`, `classifyWithProvider`) is fully unit-tested with no I/O; DB access and network calls are thin, untested wrappers around it — the same split validated earlier in this project for `lib/imap-folder-sync.ts`/`lib/imap-poll.ts`. Ollama/Gemini/Groq adapters use plain `fetch`, no new npm dependencies.

**Tech Stack:** Next.js 16 (App Router), Prisma (SQLite), TypeScript, `node --test` for unit tests.

---

### Task 1: `AiProviderConfig` schema + migration

**Files:**
- Modify: `prisma/schema.prisma`

- [ ] **Step 1: Add the `AiProviderConfig` model and `Tenant` back-relation**

Add this model near the other tenant-scoped models:

```prisma
model AiProviderConfig {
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

Inside `model Tenant`, alongside its other relation lines, add:

```prisma
ai_provider_configs AiProviderConfig[]
```

**Note the model name is `AiProviderConfig`** (single leading capital, like every other model in this schema — `EmailConnection`, `MailboxFolderMapping`), not `AIProviderConfig`. Every model here uses simple PascalCase; a name starting with two consecutive capitals (`AI...`) makes Prisma's generated client property name ambiguous to predict without checking the generated types. Avoid the ambiguity — `AiProviderConfig` generates a client property of `prisma.aiProviderConfig`, matching the pattern `EmailConnection` → `prisma.emailConnection` exactly.

- [ ] **Step 2: Run the migration**

Run: `npx prisma migrate dev --name add_ai_provider_config`
Expected: migration file created under `prisma/migrations/`, applies cleanly.

**Note:** this repo has known, pre-existing, unrelated schema/migration drift (discovered in earlier sub-projects this session). If `migrate dev`'s auto-diff tries to bundle in unrelated drift, hand-write a scoped migration instead. This particular change only needs a `CREATE TABLE` for `ai_provider_configs` — it does not touch the `tenants` table at all (the `Tenant.ai_provider_configs` line is a relation array with no physical column), so it should not be able to collide with the `tenants`-table drift seen earlier today. If a scoped migration is needed anyway:

```sql
-- CreateTable
CREATE TABLE "ai_provider_configs" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "provider_name" TEXT NOT NULL,
    "encrypted_api_key" TEXT,
    "api_host" TEXT,
    "model_name" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT false,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "ai_provider_configs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "ai_provider_configs_tenant_id_idx" ON "ai_provider_configs"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "ai_provider_configs_tenant_id_provider_name_key" ON "ai_provider_configs"("tenant_id", "provider_name");
```

Confirm with `npx prisma migrate status` that the schema is in sync afterward either way, and run `npx prisma generate`.

- [ ] **Step 3: Typecheck and commit**

Run: `npx tsc --noEmit` — expected clean.

```bash
git add prisma/schema.prisma prisma/migrations
git commit -m "feat(ai): add AiProviderConfig model + migration"
```

---

### Task 2: `lib/ai/interfaces.ts` — shared types

**Files:**
- Create: `lib/ai/interfaces.ts`

- [ ] **Step 1: Write the interface file**

```ts
// lib/ai/interfaces.ts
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
    confidence_score: number;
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
    readonly name: string;
    classify(payload: IntakePayload): Promise<ClassificationResult>;
    healthCheck(): Promise<boolean>;
}
```

- [ ] **Step 2: Typecheck and commit**

Run: `npx tsc --noEmit` — expected clean (no consumers yet, just the file itself parsing).

```bash
git add lib/ai/interfaces.ts
git commit -m "feat(ai): add AIProvider/IntakePayload/ClassificationResult types"
```

---

### Task 3: `NoOpProvider`

**Files:**
- Create: `lib/ai/providers/noop.ts`
- Test: `lib/ai/providers/noop.test.ts`

- [ ] **Step 1: Write the failing tests**

```ts
// lib/ai/providers/noop.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NoOpProvider } from './noop.ts';

test('NoOpProvider: always returns the same safe fallback result', async () => {
    const provider = new NoOpProvider();
    const result = await provider.classify({
        id: 'x', channel: 'email',
        sender: { id: 's1' },
        content: { raw_text: 'anything at all' },
        timestamp: new Date().toISOString(),
    });
    assert.deepEqual(result, {
        phase: 'General Communications',
        category: 'unclassified',
        priority: 'Medium',
        confidence_score: 0,
        detected_intent: 'unknown',
        entities: {},
        suggested_actions: ['Route to a human for review'],
        provider_meta: { provider_name: 'none', latency_ms: 0 },
    });
});

test('NoOpProvider: name is "none"', () => {
    assert.equal(new NoOpProvider().name, 'none');
});

test('NoOpProvider: healthCheck reports unavailable, not healthy', async () => {
    assert.equal(await new NoOpProvider().healthCheck(), false);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test lib/ai/providers/noop.test.ts`
Expected: FAIL — `Cannot find module './noop.ts'`

- [ ] **Step 3: Implement**

```ts
// lib/ai/providers/noop.ts
import type { AIProvider, IntakePayload, ClassificationResult } from '../interfaces';

/**
 * The safe default and fallback target. Always resolves immediately with
 * a result that routes everything to a human — never throws, never calls
 * out to anything. AIManager falls back to this whenever the configured
 * provider is missing, misconfigured, or fails.
 */
export class NoOpProvider implements AIProvider {
    readonly name = 'none';

    async classify(_payload: IntakePayload): Promise<ClassificationResult> {
        return {
            phase: 'General Communications',
            category: 'unclassified',
            priority: 'Medium',
            confidence_score: 0,
            detected_intent: 'unknown',
            entities: {},
            suggested_actions: ['Route to a human for review'],
            provider_meta: {
                provider_name: 'none',
                latency_ms: 0,
            },
        };
    }

    async healthCheck(): Promise<boolean> {
        return false;
    }
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test lib/ai/providers/noop.test.ts`
Expected: `# pass 3`, `# fail 0`

- [ ] **Step 5: Commit**

```bash
git add lib/ai/providers/noop.ts lib/ai/providers/noop.test.ts
git commit -m "feat(ai): add NoOpProvider"
```

---

### Task 4: `MockProvider`

**Files:**
- Create: `lib/ai/providers/mock.ts`
- Test: `lib/ai/providers/mock.test.ts`

- [ ] **Step 1: Write the failing tests**

```ts
// lib/ai/providers/mock.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MockProvider } from './mock.ts';
import type { IntakePayload } from '../interfaces.ts';

function payload(text: string): IntakePayload {
    return {
        id: 'x',
        channel: 'email',
        sender: { id: 's1' },
        content: { raw_text: text },
        timestamp: new Date().toISOString(),
    };
}

test('MockProvider: same input twice returns the same classification', async () => {
    const provider = new MockProvider({ latencyMs: 0 });
    const first = await provider.classify(payload('I want a demo of your pricing'));
    const second = await provider.classify(payload('I want a demo of your pricing'));
    assert.equal(first.phase, second.phase);
    assert.equal(first.category, second.category);
    assert.equal(first.priority, second.priority);
});

test('MockProvider: sales keywords route to Leads', async () => {
    const provider = new MockProvider({ latencyMs: 0 });
    const result = await provider.classify(payload('Can I get a demo and pricing quote?'));
    assert.equal(result.phase, 'Leads');
    assert.equal(result.category, 'Sales Inquiry');
});

test('MockProvider: bug/complaint keywords route to Support', async () => {
    const provider = new MockProvider({ latencyMs: 0 });
    const result = await provider.classify(payload('Your app is broken, I found a bug'));
    assert.equal(result.phase, 'Support');
    assert.equal(result.category, 'Bug Report');
});

test('MockProvider: career keywords route to General Communications', async () => {
    const provider = new MockProvider({ latencyMs: 0 });
    const result = await provider.classify(
        payload('I would like to apply for the open position, please find my resume attached')
    );
    assert.equal(result.phase, 'General Communications');
    assert.equal(result.category, 'HR/Careers');
    assert.equal(result.priority, 'Low');
});

test('MockProvider: unmatched content falls back to Support/General Inquiry', async () => {
    const provider = new MockProvider({ latencyMs: 0 });
    const result = await provider.classify(payload('Hello, just checking in'));
    assert.equal(result.phase, 'Support');
    assert.equal(result.category, 'General Inquiry');
    assert.equal(result.priority, 'Low');
});

test('MockProvider: careers keywords take priority over sales keywords when both match', async () => {
    const provider = new MockProvider({ latencyMs: 0 });
    const result = await provider.classify(
        payload('I want to apply for this position, and also get a demo of your pricing')
    );
    assert.equal(result.phase, 'General Communications');
    assert.equal(result.category, 'HR/Careers');
});

test('MockProvider: urgency keyword forces High priority regardless of phase', async () => {
    const provider = new MockProvider({ latencyMs: 0 });
    const result = await provider.classify(payload('URGENT: the site is down, this is critical'));
    assert.equal(result.priority, 'High');
    assert.equal(result.entities.urgency_reason, 'Detected urgency keyword in message');
});

test('MockProvider: honors configured latencyMs', async () => {
    const provider = new MockProvider({ latencyMs: 50 });
    const start = Date.now();
    const result = await provider.classify(payload('test'));
    const elapsed = Date.now() - start;
    assert.ok(elapsed >= 50, `expected at least 50ms elapsed, got ${elapsed}`);
    assert.ok(result.provider_meta.latency_ms >= 50);
});

test('MockProvider: name is "mock", healthCheck is always true', async () => {
    const provider = new MockProvider();
    assert.equal(provider.name, 'mock');
    assert.equal(await provider.healthCheck(), true);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test lib/ai/providers/mock.test.ts`
Expected: FAIL — `Cannot find module './mock.ts'`

- [ ] **Step 3: Implement**

```ts
// lib/ai/providers/mock.ts
import type { AIProvider, IntakePayload, ClassificationResult } from '../interfaces';

const URGENCY_PATTERN = /\b(urgent|asap|immediately|critical|down|emergency)\b/i;
// Deliberately NOT bare "job"/"position"/"apply" — those are common enough
// words in ordinary Sales/Support text ("apply this discount", "print job
// failed", "your position on refunds") that, checked first in branch order,
// they'd misroute unrelated messages into Careers. Multi-word phrases only.
const CAREERS_PATTERN = /\b(career|careers|resume|cv|hiring|job opening|job application|open position|apply for)\b/i;
const SALES_PATTERN = /\b(price|pricing|demo|quote|purchase|buy|trial)\b/i;
const SUPPORT_PATTERN = /\b(bug|broken|refund|complaint|error|not working|issue)\b/i;

interface MockClassification {
    phase: ClassificationResult['phase'];
    category: string;
    detected_intent: string;
    suggested_actions: string[];
}

function classifyText(text: string): MockClassification {
    if (CAREERS_PATTERN.test(text)) {
        return {
            phase: 'General Communications',
            category: 'HR/Careers',
            detected_intent: 'job_application',
            suggested_actions: ['Forward to HR', 'Send acknowledgment'],
        };
    }
    if (SALES_PATTERN.test(text)) {
        return {
            phase: 'Leads',
            category: 'Sales Inquiry',
            detected_intent: 'purchase_interest',
            suggested_actions: ['Assign to sales rep', 'Send pricing info'],
        };
    }
    if (SUPPORT_PATTERN.test(text)) {
        return {
            phase: 'Support',
            category: 'Bug Report',
            detected_intent: 'reporting_issue',
            suggested_actions: ['Assign to support agent', 'Create ticket'],
        };
    }
    return {
        phase: 'Support',
        category: 'General Inquiry',
        detected_intent: 'general_question',
        suggested_actions: ['Route to appropriate team'],
    };
}

/**
 * Deterministic, no network call — same input always produces the same
 * output. Used for local development and as a safe thing to activate
 * before anyone configures a real provider, so the rest of the app has
 * something realistic to react to without Ollama/Gemini/Groq running.
 */
export class MockProvider implements AIProvider {
    readonly name = 'mock';
    private readonly latencyMs: number;

    constructor(options: { latencyMs?: number } = {}) {
        this.latencyMs = options.latencyMs ?? 200;
    }

    async classify(payload: IntakePayload): Promise<ClassificationResult> {
        const start = Date.now();
        if (this.latencyMs > 0) {
            await new Promise((resolve) => setTimeout(resolve, this.latencyMs));
        }

        const text = payload.content.raw_text;
        const isUrgent = URGENCY_PATTERN.test(text);
        const classification = classifyText(text);
        const priority: ClassificationResult['priority'] = isUrgent
            ? 'High'
            : classification.phase === 'Leads'
                ? 'Medium'
                : 'Low';

        return {
            phase: classification.phase,
            category: classification.category,
            priority,
            confidence_score: 0.75,
            detected_intent: classification.detected_intent,
            entities: isUrgent ? { urgency_reason: 'Detected urgency keyword in message' } : {},
            suggested_actions: classification.suggested_actions,
            provider_meta: {
                provider_name: 'mock',
                latency_ms: Date.now() - start,
            },
        };
    }

    async healthCheck(): Promise<boolean> {
        return true;
    }
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test lib/ai/providers/mock.test.ts`
Expected: `# pass 9`, `# fail 0`

- [ ] **Step 5: Commit**

```bash
git add lib/ai/providers/mock.ts lib/ai/providers/mock.test.ts
git commit -m "feat(ai): add deterministic MockProvider"
```

---

### Task 5: `OllamaProvider`

**Files:**
- Create: `lib/ai/providers/ollama.ts`
- Test: `lib/ai/providers/ollama.test.ts`

- [ ] **Step 1: Write the failing tests**

```ts
// lib/ai/providers/ollama.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OllamaProvider } from './ollama.ts';
import type { IntakePayload } from '../interfaces.ts';

const payload: IntakePayload = {
    id: 'x', channel: 'email', sender: { id: 's1' },
    content: { raw_text: 'I need pricing for the enterprise plan' },
    timestamp: new Date().toISOString(),
};

test('OllamaProvider: classify posts to /api/generate and parses the model response', async (t) => {
    const originalFetch = global.fetch;
    let capturedUrl: string | undefined;
    let capturedBody: any;
    global.fetch = (async (url: string, init: any) => {
        capturedUrl = url;
        capturedBody = JSON.parse(init.body);
        return {
            ok: true,
            json: async () => ({
                response: JSON.stringify({
                    phase: 'Leads', category: 'Sales Inquiry', priority: 'Medium',
                    confidence_score: 0.9, detected_intent: 'purchase_interest',
                    entities: {}, suggested_actions: ['Assign to sales rep'],
                }),
            }),
        };
    }) as typeof fetch;
    t.after(() => { global.fetch = originalFetch; });

    const provider = new OllamaProvider({ host: 'http://test-host:11434', model: 'llama3.1:8b' });
    const result = await provider.classify(payload);

    assert.equal(capturedUrl, 'http://test-host:11434/api/generate');
    assert.equal(capturedBody.model, 'llama3.1:8b');
    assert.equal(capturedBody.format, 'json');
    assert.equal(result.phase, 'Leads');
    assert.equal(result.provider_meta.provider_name, 'ollama');
    assert.equal(result.provider_meta.model_name, 'llama3.1:8b');
});

test('OllamaProvider: throws on a non-OK response', async (t) => {
    const originalFetch = global.fetch;
    global.fetch = (async () => ({ ok: false, status: 500, statusText: 'Internal Server Error' })) as unknown as typeof fetch;
    t.after(() => { global.fetch = originalFetch; });

    const provider = new OllamaProvider();
    await assert.rejects(() => provider.classify(payload), /Ollama request failed: 500/);
});

test('OllamaProvider: healthCheck hits /api/tags and reports the response status', async (t) => {
    const originalFetch = global.fetch;
    let capturedUrl: string | undefined;
    global.fetch = (async (url: string) => { capturedUrl = url; return { ok: true }; }) as typeof fetch;
    t.after(() => { global.fetch = originalFetch; });

    const provider = new OllamaProvider({ host: 'http://test-host:11434' });
    assert.equal(await provider.healthCheck(), true);
    assert.equal(capturedUrl, 'http://test-host:11434/api/tags');
});

test('OllamaProvider: healthCheck returns false on network error instead of throwing', async (t) => {
    const originalFetch = global.fetch;
    global.fetch = (async () => { throw new Error('ECONNREFUSED'); }) as typeof fetch;
    t.after(() => { global.fetch = originalFetch; });

    const provider = new OllamaProvider();
    assert.equal(await provider.healthCheck(), false);
});

test('OllamaProvider: name is "ollama"', () => {
    assert.equal(new OllamaProvider().name, 'ollama');
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test lib/ai/providers/ollama.test.ts`
Expected: FAIL — `Cannot find module './ollama.ts'`

- [ ] **Step 3: Implement**

```ts
// lib/ai/providers/ollama.ts
import type { AIProvider, IntakePayload, ClassificationResult } from '../interfaces';

const DEFAULT_HOST = 'http://localhost:11434';
const DEFAULT_MODEL = 'llama3.1:8b';

const SYSTEM_PROMPT = `You are a classification engine for a customer communications platform.
Given an incoming message, respond with ONLY a JSON object (no markdown, no explanation) matching this shape:
{
  "phase": "Leads" | "Support" | "General Communications",
  "category": string,
  "priority": "Low" | "Medium" | "High",
  "confidence_score": number between 0 and 1,
  "detected_intent": string,
  "entities": { "deal_size_hint"?: string, "timeline"?: string, "urgency_reason"?: string },
  "suggested_actions": string[]
}
"Leads" is for sales inquiries, pricing requests, demo bookings. "Support" is for bug reports,
complaints, billing issues, technical queries. "General Communications" is for internal tasks,
HR/careers applications, vendor messages, and anything not customer-facing.`;

interface OllamaOptions {
    host?: string;
    model?: string;
}

export class OllamaProvider implements AIProvider {
    readonly name = 'ollama';
    private readonly host: string;
    private readonly model: string;

    constructor(options: OllamaOptions = {}) {
        this.host = options.host ?? DEFAULT_HOST;
        this.model = options.model ?? DEFAULT_MODEL;
    }

    async classify(payload: IntakePayload): Promise<ClassificationResult> {
        const start = Date.now();
        const response = await fetch(`${this.host}/api/generate`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                model: this.model,
                system: SYSTEM_PROMPT,
                prompt: buildUserPrompt(payload),
                format: 'json',
                stream: false,
            }),
        });

        if (!response.ok) {
            throw new Error(`Ollama request failed: ${response.status} ${response.statusText}`);
        }

        const body = await response.json();
        const parsed = JSON.parse(body.response);

        return {
            ...parsed,
            provider_meta: {
                provider_name: 'ollama',
                model_name: this.model,
                latency_ms: Date.now() - start,
            },
        };
    }

    async healthCheck(): Promise<boolean> {
        try {
            const response = await fetch(`${this.host}/api/tags`);
            return response.ok;
        } catch {
            return false;
        }
    }
}

function buildUserPrompt(payload: IntakePayload): string {
    const parts = [`Channel: ${payload.channel}`];
    if (payload.content.subject) parts.push(`Subject: ${payload.content.subject}`);
    parts.push(`Message: ${payload.content.raw_text}`);
    return parts.join('\n');
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test lib/ai/providers/ollama.test.ts`
Expected: `# pass 5`, `# fail 0`

- [ ] **Step 5: Commit**

```bash
git add lib/ai/providers/ollama.ts lib/ai/providers/ollama.test.ts
git commit -m "feat(ai): add OllamaProvider"
```

- [ ] **Step 6: Fix — a real model's "JSON mode" only guarantees valid JSON syntax, not the right shape**

Found in review: `format: 'json'` (and Gemini/Groq's equivalents in Tasks 6-7) constrains the model's output to *parseable* JSON, not to `ClassificationResult`'s actual shape — a small local model can return well-formed-but-wrong-shaped JSON (e.g. `{"foo":"bar"}`, or `null`). `JSON.parse` doesn't catch that; it would succeed and `classify()` would silently return a `ClassificationResult` with `phase`/`category`/etc. all `undefined`, instead of throwing. This defeats `AIManager`'s fallback-to-`NoOp` safety net from Task 8, which only triggers when a provider *throws* — a wrong-shaped-but-non-throwing return value sails straight through. Since this file is the template Gemini/Groq (Tasks 6-7) copy, fix it here with a shared validator both of those tasks will import too, rather than duplicating ad-hoc validation three times.

Create `lib/ai/providers/validate-classification.ts`:

```ts
// lib/ai/providers/validate-classification.ts
import type { ClassificationResult } from '../interfaces';

const VALID_PHASES = new Set(['Leads', 'Support', 'General Communications']);
const VALID_PRIORITIES = new Set(['Low', 'Medium', 'High']);

/**
 * A model's "JSON mode" (Ollama's `format: 'json'`, Gemini's
 * `responseMimeType: 'application/json'`, Groq's `response_format:
 * {type:'json_object'}`) only guarantees syntactically valid JSON, not
 * that it matches ClassificationResult's shape. Without this check, a
 * well-formed-but-wrong-shaped response would silently become a
 * ClassificationResult with undefined fields instead of throwing — which
 * defeats AIManager's fallback-to-NoOp safety net, since that only
 * triggers on a thrown error, not a wrong-shaped return value.
 */
export function validateClassificationShape(
    parsed: unknown
): asserts parsed is Omit<ClassificationResult, 'provider_meta'> {
    if (typeof parsed !== 'object' || parsed === null) {
        throw new Error('Model response is not a JSON object');
    }
    const obj = parsed as Record<string, unknown>;
    if (typeof obj.phase !== 'string' || !VALID_PHASES.has(obj.phase)) {
        throw new Error(`Model response has invalid or missing "phase": ${JSON.stringify(obj.phase)}`);
    }
    if (typeof obj.category !== 'string') {
        throw new Error('Model response has invalid or missing "category"');
    }
    if (typeof obj.priority !== 'string' || !VALID_PRIORITIES.has(obj.priority)) {
        throw new Error(`Model response has invalid or missing "priority": ${JSON.stringify(obj.priority)}`);
    }
    if (typeof obj.confidence_score !== 'number' || Number.isNaN(obj.confidence_score)) {
        throw new Error('Model response has invalid or missing "confidence_score"');
    }
    if (typeof obj.detected_intent !== 'string') {
        throw new Error('Model response has invalid or missing "detected_intent"');
    }
    if (typeof obj.entities !== 'object' || obj.entities === null || Array.isArray(obj.entities)) {
        throw new Error('Model response has invalid or missing "entities"');
    }
    if (!Array.isArray(obj.suggested_actions) || !obj.suggested_actions.every((a) => typeof a === 'string')) {
        throw new Error('Model response has invalid or missing "suggested_actions"');
    }
}
```

Test it at `lib/ai/providers/validate-classification.test.ts`:

```ts
// lib/ai/providers/validate-classification.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateClassificationShape } from './validate-classification.ts';

function validObject() {
    return {
        phase: 'Leads', category: 'Sales Inquiry', priority: 'Medium',
        confidence_score: 0.9, detected_intent: 'purchase_interest',
        entities: {}, suggested_actions: [],
    };
}

test('validateClassificationShape: accepts a well-formed object without throwing', () => {
    assert.doesNotThrow(() => validateClassificationShape(validObject()));
});

test('validateClassificationShape: throws on null', () => {
    assert.throws(() => validateClassificationShape(null), /not a JSON object/);
});

test('validateClassificationShape: throws on a non-object', () => {
    assert.throws(() => validateClassificationShape('null'), /not a JSON object/);
});

test('validateClassificationShape: throws on an invalid phase', () => {
    assert.throws(() => validateClassificationShape({ ...validObject(), phase: 'Unknown' }), /invalid or missing "phase"/);
});

test('validateClassificationShape: throws on a missing category', () => {
    const { category, ...rest } = validObject();
    assert.throws(() => validateClassificationShape(rest), /invalid or missing "category"/);
});

test('validateClassificationShape: throws on an invalid priority', () => {
    assert.throws(() => validateClassificationShape({ ...validObject(), priority: 'Urgent' }), /invalid or missing "priority"/);
});

test('validateClassificationShape: throws on a non-numeric confidence_score', () => {
    assert.throws(() => validateClassificationShape({ ...validObject(), confidence_score: 'high' }), /invalid or missing "confidence_score"/);
});

test('validateClassificationShape: throws on a missing detected_intent', () => {
    const { detected_intent, ...rest } = validObject();
    assert.throws(() => validateClassificationShape(rest), /invalid or missing "detected_intent"/);
});

test('validateClassificationShape: throws on entities not being an object', () => {
    assert.throws(() => validateClassificationShape({ ...validObject(), entities: 'none' }), /invalid or missing "entities"/);
});

test('validateClassificationShape: throws on entities being an array instead of an object', () => {
    assert.throws(() => validateClassificationShape({ ...validObject(), entities: [] }), /invalid or missing "entities"/);
});

test('validateClassificationShape: throws on suggested_actions not being an array', () => {
    assert.throws(() => validateClassificationShape({ ...validObject(), suggested_actions: 'do something' }), /invalid or missing "suggested_actions"/);
});

test('validateClassificationShape: throws on suggested_actions containing non-string elements', () => {
    assert.throws(() => validateClassificationShape({ ...validObject(), suggested_actions: [1, 2, 3] }), /invalid or missing "suggested_actions"/);
});
```

Wire it into `lib/ai/providers/ollama.ts` — add the import and call `validateClassificationShape(parsed)` right after `JSON.parse`, before building the return value:

```ts
import { validateClassificationShape } from './validate-classification.ts';
// ... (rest of imports/constants unchanged)

    async classify(payload: IntakePayload): Promise<ClassificationResult> {
        const start = Date.now();
        const response = await fetch(`${this.host}/api/generate`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                model: this.model,
                system: SYSTEM_PROMPT,
                prompt: buildUserPrompt(payload),
                format: 'json',
                stream: false,
            }),
        });

        if (!response.ok) {
            throw new Error(`Ollama request failed: ${response.status} ${response.statusText}`);
        }

        const body = await response.json();
        const parsed = JSON.parse(body.response);
        validateClassificationShape(parsed);

        return {
            ...parsed,
            provider_meta: {
                provider_name: 'ollama',
                model_name: this.model,
                latency_ms: Date.now() - start,
            },
        };
    }
```

Also add a class-level doc comment above `export class OllamaProvider`, matching the sibling `NoOpProvider`/`MockProvider` convention:

```ts
/**
 * Classifies via a locally-hosted Ollama model. Any failure — a non-OK
 * HTTP status, malformed JSON syntax, or valid JSON in the wrong shape —
 * is a thrown error, never a silently-wrong return value, so AIManager's
 * fallback to NoOpProvider (Task 8) actually triggers on every real
 * failure mode, not just the obvious ones.
 */
```

Add two new tests to `lib/ai/providers/ollama.test.ts` proving the failure modes this step exists to close, plus strengthen the happy-path test to check `method`/headers (not just URL/body):

```ts
test('OllamaProvider: classify posts to /api/generate and parses the model response', async (t) => {
    const originalFetch = global.fetch;
    let capturedUrl: string | undefined;
    let capturedInit: any;
    global.fetch = (async (url: string, init: any) => {
        capturedUrl = url;
        capturedInit = init;
        return {
            ok: true,
            json: async () => ({
                response: JSON.stringify({
                    phase: 'Leads', category: 'Sales Inquiry', priority: 'Medium',
                    confidence_score: 0.9, detected_intent: 'purchase_interest',
                    entities: {}, suggested_actions: ['Assign to sales rep'],
                }),
            }),
        };
    }) as typeof fetch;
    t.after(() => { global.fetch = originalFetch; });

    const provider = new OllamaProvider({ host: 'http://test-host:11434', model: 'llama3.1:8b' });
    const result = await provider.classify(payload);

    assert.equal(capturedUrl, 'http://test-host:11434/api/generate');
    assert.equal(capturedInit.method, 'POST');
    assert.equal(capturedInit.headers['Content-Type'], 'application/json');
    const capturedBody = JSON.parse(capturedInit.body);
    assert.equal(capturedBody.model, 'llama3.1:8b');
    assert.equal(capturedBody.format, 'json');
    assert.equal(result.phase, 'Leads');
    assert.equal(result.provider_meta.provider_name, 'ollama');
    assert.equal(result.provider_meta.model_name, 'llama3.1:8b');
});

test('OllamaProvider: throws when the model response field is malformed JSON', async (t) => {
    const originalFetch = global.fetch;
    global.fetch = (async () => ({
        ok: true,
        json: async () => ({ response: '{not valid json' }),
    })) as unknown as typeof fetch;
    t.after(() => { global.fetch = originalFetch; });

    const provider = new OllamaProvider();
    await assert.rejects(() => provider.classify(payload));
});

test('OllamaProvider: throws when the model returns syntactically valid but wrong-shaped JSON', async (t) => {
    const originalFetch = global.fetch;
    global.fetch = (async () => ({
        ok: true,
        json: async () => ({ response: JSON.stringify({ foo: 'bar' }) }),
    })) as unknown as typeof fetch;
    t.after(() => { global.fetch = originalFetch; });

    const provider = new OllamaProvider();
    await assert.rejects(() => provider.classify(payload), /invalid or missing "phase"/);
});
```

(This replaces the earlier, simpler happy-path test and adds two new tests — `lib/ai/providers/ollama.test.ts` now has 7 tests total, not 5.)

Run: `node --test lib/ai/providers/ollama.test.ts lib/ai/providers/validate-classification.test.ts`
Expected: `# pass 19` (7 in ollama.test.ts + 12 in validate-classification.test.ts), `# fail 0`

Run `npx tsc --noEmit` — expected clean.

```bash
git add lib/ai/providers/validate-classification.ts lib/ai/providers/validate-classification.test.ts lib/ai/providers/ollama.ts lib/ai/providers/ollama.test.ts
git commit -m "fix(ai): validate model output shape, not just JSON syntax, before returning it"
```

---

### Task 6: `GeminiProvider`

**Files:**
- Create: `lib/ai/providers/gemini.ts`
- Test: `lib/ai/providers/gemini.test.ts`

- [ ] **Step 1: Write the failing tests**

```ts
// lib/ai/providers/gemini.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GeminiProvider } from './gemini.ts';
import type { IntakePayload } from '../interfaces.ts';

const payload: IntakePayload = {
    id: 'x', channel: 'form', sender: { id: 's1' },
    content: { raw_text: 'Our production database is down, please help urgently' },
    timestamp: new Date().toISOString(),
};

test('GeminiProvider: classify posts to the generateContent endpoint with the API key and parses the response', async (t) => {
    const originalFetch = global.fetch;
    let capturedUrl: string | undefined;
    global.fetch = (async (url: string) => {
        capturedUrl = url;
        return {
            ok: true,
            json: async () => ({
                candidates: [{
                    content: {
                        parts: [{
                            text: JSON.stringify({
                                phase: 'Support', category: 'Outage', priority: 'High',
                                confidence_score: 0.95, detected_intent: 'reporting_issue',
                                entities: { urgency_reason: 'production down' },
                                suggested_actions: ['Page on-call'],
                            }),
                        }],
                    },
                }],
            }),
        };
    }) as typeof fetch;
    t.after(() => { global.fetch = originalFetch; });

    const provider = new GeminiProvider({ apiKey: 'test-key', model: 'gemini-1.5-flash' });
    const result = await provider.classify(payload);

    assert.ok(capturedUrl?.includes('gemini-1.5-flash:generateContent'));
    assert.ok(capturedUrl?.includes('key=test-key'));
    assert.equal(result.phase, 'Support');
    assert.equal(result.priority, 'High');
    assert.equal(result.provider_meta.provider_name, 'gemini');
});

test('GeminiProvider: throws on a non-OK response', async (t) => {
    const originalFetch = global.fetch;
    global.fetch = (async () => ({ ok: false, status: 403, statusText: 'Forbidden' })) as unknown as typeof fetch;
    t.after(() => { global.fetch = originalFetch; });

    const provider = new GeminiProvider({ apiKey: 'bad-key' });
    await assert.rejects(() => provider.classify(payload), /Gemini request failed: 403/);
});

test('GeminiProvider: healthCheck returns false on network error instead of throwing', async (t) => {
    const originalFetch = global.fetch;
    global.fetch = (async () => { throw new Error('network down'); }) as typeof fetch;
    t.after(() => { global.fetch = originalFetch; });

    const provider = new GeminiProvider({ apiKey: 'test-key' });
    assert.equal(await provider.healthCheck(), false);
});

test('GeminiProvider: healthCheck hits the model metadata endpoint, not generateContent', async (t) => {
    const originalFetch = global.fetch;
    let capturedUrl: string | undefined;
    global.fetch = (async (url: string) => { capturedUrl = url; return { ok: true }; }) as typeof fetch;
    t.after(() => { global.fetch = originalFetch; });

    const provider = new GeminiProvider({ apiKey: 'test-key', model: 'gemini-1.5-flash' });
    assert.equal(await provider.healthCheck(), true);
    assert.ok(capturedUrl?.includes('gemini-1.5-flash'));
    assert.ok(capturedUrl?.includes('key=test-key'));
    assert.ok(!capturedUrl?.includes(':generateContent'), 'healthCheck must not invoke real (billed) inference');
});

test('GeminiProvider: name is "gemini"', () => {
    assert.equal(new GeminiProvider({ apiKey: 'test-key' }).name, 'gemini');
});

test('GeminiProvider: throws when the model returns syntactically valid but wrong-shaped JSON', async (t) => {
    const originalFetch = global.fetch;
    global.fetch = (async () => ({
        ok: true,
        json: async () => ({
            candidates: [{ content: { parts: [{ text: JSON.stringify({ foo: 'bar' }) }] } }],
        }),
    })) as unknown as typeof fetch;
    t.after(() => { global.fetch = originalFetch; });

    const provider = new GeminiProvider({ apiKey: 'test-key' });
    await assert.rejects(() => provider.classify(payload), /invalid or missing "phase"/);
});

test('GeminiProvider: throws when the model response text is malformed JSON', async (t) => {
    const originalFetch = global.fetch;
    global.fetch = (async () => ({
        ok: true,
        json: async () => ({
            candidates: [{ content: { parts: [{ text: '{not valid json' }] } }],
        }),
    })) as unknown as typeof fetch;
    t.after(() => { global.fetch = originalFetch; });

    const provider = new GeminiProvider({ apiKey: 'test-key' });
    await assert.rejects(() => provider.classify(payload));
});
```

(7 tests total, not 4 — the plan text below reflects the corrected count. Two gaps closed here: `responseMimeType: 'application/json'` only guarantees valid JSON syntax, not the right shape (same as Task 5's `OllamaProvider`); and the original `healthCheck()` invoked real `generateContent` inference, which would bill/consume quota on every health check — switched to the free model-metadata GET endpoint, matching Ollama's `/api/tags` and Groq's `/models` pattern.)

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test lib/ai/providers/gemini.test.ts`
Expected: FAIL — `Cannot find module './gemini.ts'`

- [ ] **Step 3: Implement**

```ts
// lib/ai/providers/gemini.ts
import type { AIProvider, IntakePayload, ClassificationResult } from '../interfaces';
import { validateClassificationShape } from './validate-classification.ts';

const DEFAULT_MODEL = 'gemini-1.5-flash';

const SYSTEM_PROMPT = `You are a classification engine for a customer communications platform.
Given an incoming message, respond with ONLY a JSON object matching this shape:
{
  "phase": "Leads" | "Support" | "General Communications",
  "category": string,
  "priority": "Low" | "Medium" | "High",
  "confidence_score": number between 0 and 1,
  "detected_intent": string,
  "entities": { "deal_size_hint"?: string, "timeline"?: string, "urgency_reason"?: string },
  "suggested_actions": string[]
}
"Leads" is for sales inquiries, pricing requests, demo bookings. "Support" is for bug reports,
complaints, billing issues, technical queries. "General Communications" is for internal tasks,
HR/careers applications, vendor messages, and anything not customer-facing.`;

interface GeminiOptions {
    apiKey: string;
    model?: string;
}

/**
 * Classifies via Google Gemini. Any failure — a non-OK HTTP status,
 * malformed JSON syntax, or valid JSON in the wrong shape — is a thrown
 * error, never a silently-wrong return value, so AIManager's fallback to
 * NoOpProvider (Task 8) actually triggers on every real failure mode.
 */
export class GeminiProvider implements AIProvider {
    readonly name = 'gemini';
    private readonly apiKey: string;
    private readonly model: string;

    constructor(options: GeminiOptions) {
        this.apiKey = options.apiKey;
        this.model = options.model ?? DEFAULT_MODEL;
    }

    async classify(payload: IntakePayload): Promise<ClassificationResult> {
        const start = Date.now();
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${this.model}:generateContent?key=${this.apiKey}`;
        const response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                contents: [{ parts: [{ text: buildUserPrompt(payload) }] }],
                systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
                generationConfig: { responseMimeType: 'application/json' },
            }),
        });

        if (!response.ok) {
            throw new Error(`Gemini request failed: ${response.status} ${response.statusText}`);
        }

        const body = await response.json();
        const text = body.candidates[0].content.parts[0].text;
        const parsed = JSON.parse(text);
        validateClassificationShape(parsed);

        return {
            ...parsed,
            provider_meta: {
                provider_name: 'gemini',
                model_name: this.model,
                latency_ms: Date.now() - start,
            },
        };
    }

    async healthCheck(): Promise<boolean> {
        try {
            // A model-metadata GET, not generateContent — this must not
            // invoke real inference, since a periodic health check that
            // bills for a live model call every time it runs is a real
            // cost trap. Ollama's /api/tags and Groq's /models are both
            // free metadata endpoints; this is the equivalent for Gemini.
            const url = `https://generativelanguage.googleapis.com/v1beta/models/${this.model}?key=${this.apiKey}`;
            const response = await fetch(url);
            return response.ok;
        } catch {
            return false;
        }
    }
}

function buildUserPrompt(payload: IntakePayload): string {
    const parts = [`Channel: ${payload.channel}`];
    if (payload.content.subject) parts.push(`Subject: ${payload.content.subject}`);
    parts.push(`Message: ${payload.content.raw_text}`);
    return parts.join('\n');
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test lib/ai/providers/gemini.test.ts`
Expected: `# pass 7`, `# fail 0`

- [ ] **Step 5: Commit**

```bash
git add lib/ai/providers/gemini.ts lib/ai/providers/gemini.test.ts
git commit -m "feat(ai): add GeminiProvider"
```

---

### Task 7: `GroqProvider`

**Files:**
- Create: `lib/ai/providers/groq.ts`
- Test: `lib/ai/providers/groq.test.ts`

- [ ] **Step 1: Write the failing tests**

```ts
// lib/ai/providers/groq.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GroqProvider } from './groq.ts';
import type { IntakePayload } from '../interfaces.ts';

const payload: IntakePayload = {
    id: 'x', channel: 'whatsapp', sender: { id: 's1' },
    content: { raw_text: 'I would like to apply for the open marketing role' },
    timestamp: new Date().toISOString(),
};

test('GroqProvider: classify posts to chat/completions with a bearer token and parses the response', async (t) => {
    const originalFetch = global.fetch;
    let capturedUrl: string | undefined;
    let capturedHeaders: any;
    let capturedBody: any;
    global.fetch = (async (url: string, init: any) => {
        capturedUrl = url;
        capturedHeaders = init.headers;
        capturedBody = JSON.parse(init.body);
        return {
            ok: true,
            json: async () => ({
                choices: [{
                    message: {
                        content: JSON.stringify({
                            phase: 'General Communications', category: 'HR/Careers', priority: 'Low',
                            confidence_score: 0.88, detected_intent: 'job_application',
                            entities: {}, suggested_actions: ['Forward to HR'],
                        }),
                    },
                }],
            }),
        };
    }) as typeof fetch;
    t.after(() => { global.fetch = originalFetch; });

    const provider = new GroqProvider({ apiKey: 'test-key', model: 'llama-3.1-8b-instant' });
    const result = await provider.classify(payload);

    assert.equal(capturedUrl, 'https://api.groq.com/openai/v1/chat/completions');
    assert.equal(capturedHeaders.Authorization, 'Bearer test-key');
    assert.equal(capturedBody.response_format.type, 'json_object');
    assert.equal(result.phase, 'General Communications');
    assert.equal(result.provider_meta.provider_name, 'groq');
});

test('GroqProvider: throws on a non-OK response', async (t) => {
    const originalFetch = global.fetch;
    global.fetch = (async () => ({ ok: false, status: 401, statusText: 'Unauthorized' })) as unknown as typeof fetch;
    t.after(() => { global.fetch = originalFetch; });

    const provider = new GroqProvider({ apiKey: 'bad-key' });
    await assert.rejects(() => provider.classify(payload), /Groq request failed: 401/);
});

test('GroqProvider: healthCheck returns false on network error instead of throwing', async (t) => {
    const originalFetch = global.fetch;
    global.fetch = (async () => { throw new Error('network down'); }) as typeof fetch;
    t.after(() => { global.fetch = originalFetch; });

    const provider = new GroqProvider({ apiKey: 'test-key' });
    assert.equal(await provider.healthCheck(), false);
});

test('GroqProvider: healthCheck hits the models endpoint with a bearer token', async (t) => {
    const originalFetch = global.fetch;
    let capturedUrl: string | undefined;
    let capturedHeaders: any;
    global.fetch = (async (url: string, init: any) => {
        capturedUrl = url;
        capturedHeaders = init.headers;
        return { ok: true };
    }) as typeof fetch;
    t.after(() => { global.fetch = originalFetch; });

    const provider = new GroqProvider({ apiKey: 'test-key' });
    assert.equal(await provider.healthCheck(), true);
    assert.equal(capturedUrl, 'https://api.groq.com/openai/v1/models');
    assert.equal(capturedHeaders.Authorization, 'Bearer test-key');
});

test('GroqProvider: name is "groq"', () => {
    assert.equal(new GroqProvider({ apiKey: 'test-key' }).name, 'groq');
});

test('GroqProvider: throws when the model returns syntactically valid but wrong-shaped JSON', async (t) => {
    const originalFetch = global.fetch;
    global.fetch = (async () => ({
        ok: true,
        json: async () => ({
            choices: [{ message: { content: JSON.stringify({ foo: 'bar' }) } }],
        }),
    })) as unknown as typeof fetch;
    t.after(() => { global.fetch = originalFetch; });

    const provider = new GroqProvider({ apiKey: 'test-key' });
    await assert.rejects(() => provider.classify(payload), /invalid or missing "phase"/);
});

test('GroqProvider: throws when the model response content is malformed JSON', async (t) => {
    const originalFetch = global.fetch;
    global.fetch = (async () => ({
        ok: true,
        json: async () => ({
            choices: [{ message: { content: '{not valid json' } }],
        }),
    })) as unknown as typeof fetch;
    t.after(() => { global.fetch = originalFetch; });

    const provider = new GroqProvider({ apiKey: 'test-key' });
    await assert.rejects(() => provider.classify(payload));
});
```

(7 tests total, not 4. Two gaps closed proactively, matching what review rounds found for Ollama/Gemini: `response_format: {type:'json_object'}` only guarantees valid JSON syntax, not the right shape (wrong-shape + malformed-syntax tests); and healthCheck's request construction wasn't otherwise verified (URL + auth header test). Groq's `healthCheck()` already used the free `/models` metadata endpoint from the start — no billed-inference issue like Gemini's needed fixing here.)

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test lib/ai/providers/groq.test.ts`
Expected: FAIL — `Cannot find module './groq.ts'`

- [ ] **Step 3: Implement**

```ts
// lib/ai/providers/groq.ts
import type { AIProvider, IntakePayload, ClassificationResult } from '../interfaces';
import { validateClassificationShape } from './validate-classification.ts';

const DEFAULT_MODEL = 'llama-3.1-8b-instant';
const API_BASE = 'https://api.groq.com/openai/v1';

const SYSTEM_PROMPT = `You are a classification engine for a customer communications platform.
Respond with ONLY a JSON object matching this shape:
{
  "phase": "Leads" | "Support" | "General Communications",
  "category": string,
  "priority": "Low" | "Medium" | "High",
  "confidence_score": number between 0 and 1,
  "detected_intent": string,
  "entities": { "deal_size_hint"?: string, "timeline"?: string, "urgency_reason"?: string },
  "suggested_actions": string[]
}
"Leads" is for sales inquiries, pricing requests, demo bookings. "Support" is for bug reports,
complaints, billing issues, technical queries. "General Communications" is for internal tasks,
HR/careers applications, vendor messages, and anything not customer-facing.`;

interface GroqOptions {
    apiKey: string;
    model?: string;
}

/**
 * Classifies via Groq Cloud. Any failure — a non-OK HTTP status,
 * malformed JSON syntax, or valid JSON in the wrong shape — is a thrown
 * error, never a silently-wrong return value, so AIManager's fallback to
 * NoOpProvider (Task 8) actually triggers on every real failure mode.
 */
export class GroqProvider implements AIProvider {
    readonly name = 'groq';
    private readonly apiKey: string;
    private readonly model: string;

    constructor(options: GroqOptions) {
        this.apiKey = options.apiKey;
        this.model = options.model ?? DEFAULT_MODEL;
    }

    async classify(payload: IntakePayload): Promise<ClassificationResult> {
        const start = Date.now();
        const response = await fetch(`${API_BASE}/chat/completions`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${this.apiKey}`,
            },
            body: JSON.stringify({
                model: this.model,
                response_format: { type: 'json_object' },
                messages: [
                    { role: 'system', content: SYSTEM_PROMPT },
                    { role: 'user', content: buildUserPrompt(payload) },
                ],
            }),
        });

        if (!response.ok) {
            throw new Error(`Groq request failed: ${response.status} ${response.statusText}`);
        }

        const body = await response.json();
        const parsed = JSON.parse(body.choices[0].message.content);
        validateClassificationShape(parsed);

        return {
            ...parsed,
            provider_meta: {
                provider_name: 'groq',
                model_name: this.model,
                latency_ms: Date.now() - start,
            },
        };
    }

    async healthCheck(): Promise<boolean> {
        try {
            const response = await fetch(`${API_BASE}/models`, {
                headers: { Authorization: `Bearer ${this.apiKey}` },
            });
            return response.ok;
        } catch {
            return false;
        }
    }
}

function buildUserPrompt(payload: IntakePayload): string {
    const parts = [`Channel: ${payload.channel}`];
    if (payload.content.subject) parts.push(`Subject: ${payload.content.subject}`);
    parts.push(`Message: ${payload.content.raw_text}`);
    return parts.join('\n');
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test lib/ai/providers/groq.test.ts`
Expected: `# pass 7`, `# fail 0`

- [ ] **Step 5: Commit**

```bash
git add lib/ai/providers/groq.ts lib/ai/providers/groq.test.ts
git commit -m "feat(ai): add GroqProvider"
```

---

### Task 8: `AIManager` — provider selection + fallback

**Files:**
- Create: `lib/ai/manager.ts`
- Test: `lib/ai/manager.test.ts`

- [ ] **Step 1: Write the failing tests**

```ts
// lib/ai/manager.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildProvider, classifyWithProvider } from './manager.ts';
import type { AIProvider, IntakePayload, ClassificationResult } from './interfaces.ts';

const payload: IntakePayload = {
    id: 'x', channel: 'email', sender: { id: 's1' },
    content: { raw_text: 'test message' },
    timestamp: new Date().toISOString(),
};

test('buildProvider: null config returns NoOpProvider', () => {
    assert.equal(buildProvider(null).name, 'none');
});

test('buildProvider: unknown provider_name returns NoOpProvider', () => {
    assert.equal(
        buildProvider({ provider_name: 'unknown-thing', encrypted_api_key: null, api_host: null, model_name: null }).name,
        'none'
    );
});

test('buildProvider: "mock" returns MockProvider', () => {
    assert.equal(
        buildProvider({ provider_name: 'mock', encrypted_api_key: null, api_host: null, model_name: null }).name,
        'mock'
    );
});

test('buildProvider: "ollama" returns OllamaProvider', () => {
    assert.equal(
        buildProvider({ provider_name: 'ollama', encrypted_api_key: null, api_host: 'http://x:11434', model_name: 'llama3.1:8b' }).name,
        'ollama'
    );
});

test('buildProvider: "gemini" without an api key falls back to NoOpProvider rather than crash', () => {
    assert.equal(
        buildProvider({ provider_name: 'gemini', encrypted_api_key: null, api_host: null, model_name: null }).name,
        'none'
    );
});

test('buildProvider: "groq" without an api key falls back to NoOpProvider rather than crash', () => {
    assert.equal(
        buildProvider({ provider_name: 'groq', encrypted_api_key: null, api_host: null, model_name: null }).name,
        'none'
    );
});

test('buildProvider: "gemini" with a corrupted stored key falls back to NoOpProvider rather than throw', () => {
    assert.equal(
        buildProvider({ provider_name: 'gemini', encrypted_api_key: 'not-a-valid-encrypted-string', api_host: null, model_name: null }).name,
        'none'
    );
});

test('buildProvider: "groq" with a corrupted stored key falls back to NoOpProvider rather than throw', () => {
    assert.equal(
        buildProvider({ provider_name: 'groq', encrypted_api_key: 'not-a-valid-encrypted-string', api_host: null, model_name: null }).name,
        'none'
    );
});

test('classifyWithProvider: returns the real provider result on success', async () => {
    const fakeResult: ClassificationResult = {
        phase: 'Leads', category: 'Sales Inquiry', priority: 'Medium', confidence_score: 0.9,
        detected_intent: 'purchase_interest', entities: {}, suggested_actions: [],
        provider_meta: { provider_name: 'fake', latency_ms: 5 },
    };
    const fakeProvider: AIProvider = {
        name: 'fake',
        classify: async () => fakeResult,
        healthCheck: async () => true,
    };
    const result = await classifyWithProvider(fakeProvider, payload);
    assert.deepEqual(result, fakeResult);
});

test('classifyWithProvider: falls back to NoOp result when the provider throws', async () => {
    const throwingProvider: AIProvider = {
        name: 'broken',
        classify: async () => { throw new Error('provider exploded'); },
        healthCheck: async () => false,
    };
    const result = await classifyWithProvider(throwingProvider, payload);
    assert.equal(result.provider_meta.provider_name, 'none');
    assert.equal(result.phase, 'General Communications');
});

test('classifyWithProvider: falls back to NoOp result when the provider exceeds the timeout', async () => {
    const slowProvider: AIProvider = {
        name: 'slow',
        classify: () => new Promise((resolve) => setTimeout(() => resolve({} as ClassificationResult), 200)),
        healthCheck: async () => true,
    };
    const result = await classifyWithProvider(slowProvider, payload, 20);
    assert.equal(result.provider_meta.provider_name, 'none');
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test lib/ai/manager.test.ts`
Expected: FAIL — `Cannot find module './manager.ts'`

- [ ] **Step 3: Implement**

```ts
// lib/ai/manager.ts
import { prisma } from '@/lib/db';
import { decryptSecret } from '@/lib/crypto';
import type { AIProvider, IntakePayload, ClassificationResult } from './interfaces';
import { MockProvider } from './providers/mock';
import { OllamaProvider } from './providers/ollama';
import { GeminiProvider } from './providers/gemini';
import { GroqProvider } from './providers/groq';
import { NoOpProvider } from './providers/noop';

const CLASSIFY_TIMEOUT_MS = 15_000;

export interface AIProviderConfigLike {
    provider_name: string;
    encrypted_api_key: string | null;
    api_host: string | null;
    model_name: string | null;
}

/**
 * Pure: given a config row (or null, meaning nothing is active for this
 * tenant), returns the matching provider instance. No I/O — this is the
 * piece that's actually worth unit testing; the DB fetch around it
 * (getActiveProvider below) is a thin, untested wrapper, same split as
 * lib/imap-folder-sync.ts's resolveFolderSyncTargets vs lib/imap-poll.ts.
 */
export function buildProvider(config: AIProviderConfigLike | null): AIProvider {
    if (!config) return new NoOpProvider();

    switch (config.provider_name) {
        case 'mock':
            return new MockProvider();
        case 'ollama':
            return new OllamaProvider({
                host: config.api_host ?? undefined,
                model: config.model_name ?? undefined,
            });
        case 'gemini':
            if (!config.encrypted_api_key) return new NoOpProvider();
            try {
                return new GeminiProvider({
                    apiKey: decryptSecret(config.encrypted_api_key),
                    model: config.model_name ?? undefined,
                });
            } catch (error) {
                console.error('Failed to construct GeminiProvider (corrupted stored credential?), falling back to NoOp:', error);
                return new NoOpProvider();
            }
        case 'groq':
            if (!config.encrypted_api_key) return new NoOpProvider();
            try {
                return new GroqProvider({
                    apiKey: decryptSecret(config.encrypted_api_key),
                    model: config.model_name ?? undefined,
                });
            } catch (error) {
                console.error('Failed to construct GroqProvider (corrupted stored credential?), falling back to NoOp:', error);
                return new NoOpProvider();
            }
        default:
            return new NoOpProvider();
    }
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`Timed out after ${timeoutMs}ms`)), timeoutMs);
        promise.then(
            (value) => { clearTimeout(timer); resolve(value); },
            (error) => { clearTimeout(timer); reject(error); }
        );
    });
}

/**
 * Runs classify() with a timeout, and falls back to NoOpProvider's result
 * — never an unhandled rejection — if the provider throws or doesn't
 * respond in time. This is the "the system degrades gracefully" guarantee
 * from the design doc, and every caller goes through it regardless of
 * which provider is active.
 */
export async function classifyWithProvider(
    provider: AIProvider,
    payload: IntakePayload,
    timeoutMs: number = CLASSIFY_TIMEOUT_MS
): Promise<ClassificationResult> {
    try {
        return await withTimeout(provider.classify(payload), timeoutMs);
    } catch (error) {
        console.error(`AI provider "${provider.name}" failed, falling back to NoOp:`, error);
        return new NoOpProvider().classify(payload);
    }
}

/**
 * DB-fetching wrapper — reads fresh on every call, no caching, so a
 * Settings-page change takes effect on the very next call with no
 * invalidation logic needed.
 */
export async function getActiveProvider(tenantId: string): Promise<AIProvider> {
    const config = await prisma.aiProviderConfig.findFirst({
        where: { tenant_id: tenantId, is_active: true },
    });
    return buildProvider(config);
}

/**
 * Convenience wrapper combining the two pieces above for callers that
 * just want "classify this for this tenant, safely."
 */
export async function classifyWithFallback(
    tenantId: string,
    payload: IntakePayload
): Promise<ClassificationResult> {
    const provider = await getActiveProvider(tenantId);
    return classifyWithProvider(provider, payload);
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test lib/ai/manager.test.ts`
Expected: `# pass 11`, `# fail 0`

- [ ] **Step 5: Typecheck and commit**

Run: `npx tsc --noEmit` — expected clean. If `prisma.aiProviderConfig` doesn't resolve, run `npx prisma generate` first (Task 1 should have already done this, but confirm).

```bash
git add lib/ai/manager.ts lib/ai/manager.test.ts
git commit -m "feat(ai): add AIManager with graceful fallback to NoOpProvider"
```

---

### Task 9: Settings API routes

**Files:**
- Create: `lib/ai/config-access.ts`
- Create: `app/api/settings/ai-providers/route.ts`
- Create: `app/api/settings/ai-providers/[id]/route.ts`
- Create: `app/api/settings/ai-providers/[id]/activate/route.ts`
- Create: `app/api/settings/ai-providers/[id]/test/route.ts`

- [ ] **Step 1: Shared tenant-ownership helper**

```ts
// lib/ai/config-access.ts
import { prisma } from '@/lib/db';
import type { AiProviderConfig } from '@prisma/client';

export type OwnedConfigResult =
    | { config: AiProviderConfig }
    | { error: Response };

/**
 * Fetches an AiProviderConfig by id and verifies it belongs to the
 * calling tenant, returning a ready-to-return 404 if not — same pattern
 * as lib/email-connections.ts's requireOwnedConnection, applied from the
 * start instead of copy-pasted five times and fixed later.
 */
export async function requireOwnedAiProviderConfig(id: string): Promise<OwnedConfigResult> {
    const tenantId = process.env.NEXT_PUBLIC_MOCK_TENANT_ID;
    const config = await prisma.aiProviderConfig.findUnique({ where: { id } });
    if (!config || config.tenant_id !== tenantId) {
        return { error: Response.json({ error: 'AI provider config not found' }, { status: 404 }) };
    }
    return { config };
}
```

- [ ] **Step 2: List + create/update route**

```ts
// app/api/settings/ai-providers/route.ts
import { prisma } from '@/lib/db';
import { encryptSecret } from '@/lib/crypto';

const VALID_PROVIDERS = new Set(['mock', 'ollama', 'gemini', 'groq', 'none']);
const SELECT_SAFE_FIELDS = {
    id: true,
    provider_name: true,
    api_host: true,
    model_name: true,
    is_active: true,
    created_at: true,
    updated_at: true,
} as const;

/**
 * GET /api/settings/ai-providers
 *
 * Lists every AI provider this tenant has configured. Never returns the
 * encrypted API key — SELECT_SAFE_FIELDS omits it entirely, matching how
 * EmailConnection's password columns never leave the server.
 */
export async function GET() {
    try {
        const tenantId = process.env.NEXT_PUBLIC_MOCK_TENANT_ID;
        const configs = await prisma.aiProviderConfig.findMany({
            where: { tenant_id: tenantId },
            select: SELECT_SAFE_FIELDS,
            orderBy: { created_at: 'asc' },
        });
        return Response.json({ data: configs });
    } catch (error) {
        console.error('List AI provider configs error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}

/**
 * POST /api/settings/ai-providers
 *
 * Creates or updates a provider's config — one row per (tenant, provider),
 * so re-saving the same provider's settings updates it in place instead
 * of creating a duplicate. Never activates on its own; a separate
 * /activate call is required, so saving new credentials for a provider
 * you're not using yet can't accidentally switch the live one.
 */
export async function POST(request: Request) {
    try {
        const tenantId = process.env.NEXT_PUBLIC_MOCK_TENANT_ID;
        if (!tenantId) {
            return Response.json({ error: 'Tenant ID not configured' }, { status: 500 });
        }

        const body = await request.json();
        const { provider_name, api_key, api_host, model_name } = body;

        if (typeof provider_name !== 'string' || !VALID_PROVIDERS.has(provider_name)) {
            return Response.json(
                { error: `provider_name must be one of ${[...VALID_PROVIDERS].join(', ')}` },
                { status: 400 }
            );
        }

        const config = await prisma.aiProviderConfig.upsert({
            where: { tenant_id_provider_name: { tenant_id: tenantId, provider_name } },
            update: {
                api_host: api_host || null,
                model_name: model_name || null,
                ...(api_key ? { encrypted_api_key: encryptSecret(api_key) } : {}),
            },
            create: {
                tenant_id: tenantId,
                provider_name,
                api_host: api_host || null,
                model_name: model_name || null,
                encrypted_api_key: api_key ? encryptSecret(api_key) : null,
            },
            select: SELECT_SAFE_FIELDS,
        });

        return Response.json({ data: config }, { status: 201 });
    } catch (error) {
        console.error('Save AI provider config error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
```

- [ ] **Step 3: Delete route**

```ts
// app/api/settings/ai-providers/[id]/route.ts
import { prisma } from '@/lib/db';
import { requireOwnedAiProviderConfig } from '@/lib/ai/config-access';

/**
 * DELETE /api/settings/ai-providers/:id
 *
 * Removes a configured provider. If it was the active one, is_active
 * simply goes away with the row — getActiveProvider then finds no active
 * row for the tenant and falls back to NoOpProvider, the same
 * graceful-degradation path as a misconfigured provider failing.
 */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const { id } = await params;
        const result = await requireOwnedAiProviderConfig(id);
        if ('error' in result) return result.error;

        await prisma.aiProviderConfig.delete({ where: { id } });
        return Response.json({ success: true });
    } catch (error) {
        console.error('Delete AI provider config error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
```

- [ ] **Step 4: Activate route**

```ts
// app/api/settings/ai-providers/[id]/activate/route.ts
import { prisma } from '@/lib/db';
import { requireOwnedAiProviderConfig } from '@/lib/ai/config-access';

/**
 * POST /api/settings/ai-providers/:id/activate
 *
 * Makes this the tenant's active provider — radio-button semantics, not
 * a toggle: deactivates every other config row for the tenant in the
 * same transaction, so exactly one (or zero) rows have is_active true at
 * a time. Mirrors EmailConnection.purpose's reassignment pattern.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const { id } = await params;
        const result = await requireOwnedAiProviderConfig(id);
        if ('error' in result) return result.error;
        const { config } = result;

        const updated = await prisma.$transaction(async (tx) => {
            await tx.aiProviderConfig.updateMany({
                where: { tenant_id: config.tenant_id, id: { not: id } },
                data: { is_active: false },
            });
            return tx.aiProviderConfig.update({
                where: { id },
                data: { is_active: true },
                select: {
                    id: true, provider_name: true, api_host: true, model_name: true,
                    is_active: true, created_at: true, updated_at: true,
                },
            });
        });

        return Response.json({ data: updated });
    } catch (error) {
        console.error('Activate AI provider config error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
```

- [ ] **Step 5: Test-connection route**

```ts
// app/api/settings/ai-providers/[id]/test/route.ts
import { requireOwnedAiProviderConfig } from '@/lib/ai/config-access';
import { buildProvider } from '@/lib/ai/manager';

/**
 * POST /api/settings/ai-providers/:id/test
 *
 * Builds the real provider instance from this row's config (mirroring
 * exactly what getActiveProvider would construct if this row were
 * active) and calls its healthCheck() — lets a user verify
 * credentials/host before activating, the same "Test Connection"
 * pattern EmailConnection already uses.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const { id } = await params;
        const result = await requireOwnedAiProviderConfig(id);
        if ('error' in result) return result.error;
        const { config } = result;

        const provider = buildProvider(config);
        const healthy = await provider.healthCheck();

        return Response.json({ data: { healthy, provider_name: provider.name } });
    } catch (error) {
        console.error('Test AI provider config error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
```

- [ ] **Step 6: Typecheck and commit**

Run: `npx tsc --noEmit` — expected clean.

```bash
git add lib/ai/config-access.ts app/api/settings/ai-providers
git commit -m "feat(ai): add AI provider settings API routes"
```

---

### Task 10: Settings UI page

**Files:**
- Create: `app/(dashboard)/settings/ai/page.tsx`
- Modify: `app/(dashboard)/settings/layout.tsx`

- [ ] **Step 1: Add the nav entry**

In `app/(dashboard)/settings/layout.tsx`, the `SETTINGS_NAV` array currently reads (confirmed exact current content):

```ts
const SETTINGS_NAV: SettingsNavGroup[] = [
    {
        label: 'Account',
        items: [{ name: 'Profile', href: '/settings/profile' }],
    },
    {
        label: 'Email',
        items: [
            { name: 'Connections', href: '/settings/email' },
            { name: 'Mailbox Mapping', href: '/settings/email/mailboxes' },
            { name: 'Sync', href: '/settings/email/sync' },
            { name: 'Signature', href: '/settings/email/signature' },
        ],
    },
    {
        label: 'WhatsApp',
        items: [{ name: 'WhatsApp Numbers', href: '/settings/whatsapp' }],
    },
    {
        label: 'Workflow',
        items: [
            { name: 'Routing', href: '/settings/workflow/routing' },
            { name: 'SLA', href: '/settings/workflow/sla' },
            { name: 'Escalation', href: '/settings/workflow/escalation' },
        ],
    },
    {
        label: 'Notifications',
        items: [{ name: 'Notifications', href: '/settings/notifications' }],
    },
    {
        label: 'Team',
        items: [
            { name: 'Users', href: '/settings/team/users' },
            { name: 'Roles', href: '/settings/team/roles' },
            { name: 'Departments', href: '/settings/team/departments' },
        ],
    },
    {
        label: 'Security',
        items: [{ name: 'Security', href: '/settings/security' }],
    },
];
```

Add a new `AI` group right after `Workflow` (before `Notifications`):

```ts
    {
        label: 'Workflow',
        items: [
            { name: 'Routing', href: '/settings/workflow/routing' },
            { name: 'SLA', href: '/settings/workflow/sla' },
            { name: 'Escalation', href: '/settings/workflow/escalation' },
        ],
    },
    {
        label: 'AI',
        items: [{ name: 'AI Provider', href: '/settings/ai' }],
    },
    {
        label: 'Notifications',
        items: [{ name: 'Notifications', href: '/settings/notifications' }],
    },
```

(Only the new `AI` group is an addition — everything else in the file stays exactly as-is.)

- [ ] **Step 2: The settings page**

```tsx
// app/(dashboard)/settings/ai/page.tsx
"use client";

import { useEffect, useState, useCallback, useMemo } from 'react';
import { Cpu, CheckCircle2, RefreshCw, Trash2 } from 'lucide-react';
import { cn } from '@/components/ui/dashboard-components';
import { useToast } from '@/components/ui/toast';
import { ConfirmationDialog } from '@/components/dialogs/confirm-dialog';

interface AiProviderConfigSummary {
    id: string;
    provider_name: string;
    api_host: string | null;
    model_name: string | null;
    is_active: boolean;
}

const PROVIDER_OPTIONS = [
    { value: 'mock', label: 'Mock (development)', needsKey: false, needsHost: false },
    { value: 'ollama', label: 'Ollama (self-hosted)', needsKey: false, needsHost: true },
    { value: 'gemini', label: 'Google Gemini', needsKey: true, needsHost: false },
    { value: 'groq', label: 'Groq Cloud', needsKey: true, needsHost: false },
] as const;

function providerLabel(name: string): string {
    return PROVIDER_OPTIONS.find((p) => p.value === name)?.label ?? name;
}

function Field({
    label,
    placeholder,
    type = 'text',
    value,
    onChange,
}: {
    label: string;
    placeholder: string;
    type?: string;
    value: string;
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
}) {
    return (
        <div className="flex flex-col gap-1.5">
            <label className="text-xs text-zinc-500">{label}</label>
            <input
                type={type}
                placeholder={placeholder}
                value={value}
                onChange={onChange}
                autoComplete="off"
                className="px-3 py-2 rounded-lg bg-zinc-900/50 border border-zinc-800 text-sm text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            />
        </div>
    );
}

export default function AiProviderSettingsPage() {
    const [configs, setConfigs] = useState<AiProviderConfigSummary[] | null>(null);
    const [adding, setAdding] = useState(false);
    const [newProvider, setNewProvider] = useState<string>('mock');
    const [newApiKey, setNewApiKey] = useState('');
    const [newHost, setNewHost] = useState('');
    const [newModel, setNewModel] = useState('');
    const [saving, setSaving] = useState(false);
    const [actingOn, setActingOn] = useState<string | null>(null);
    const [removeTarget, setRemoveTarget] = useState<AiProviderConfigSummary | null>(null);
    const [removing, setRemoving] = useState(false);
    const { showToast } = useToast();

    const loadConfigs = useCallback(() => {
        fetch('/api/settings/ai-providers')
            .then((r) => r.json())
            .then((body) => setConfigs(body.data || []))
            .catch(() => showToast('Failed to load AI providers.', 'error'));
    }, [showToast]);

    useEffect(() => {
        loadConfigs();
    }, [loadConfigs]);

    const selectedOption = PROVIDER_OPTIONS.find((p) => p.value === newProvider);
    const existingConfigForSelection = useMemo(
        () => configs?.find((c) => c.provider_name === newProvider) ?? null,
        [configs, newProvider]
    );

    const openAddForm = () => {
        setNewProvider('mock');
        setNewApiKey('');
        setNewHost('');
        setNewModel('');
        setAdding(true);
    };

    const handleProviderChange = (value: string) => {
        setNewProvider(value);
        const existing = configs?.find((c) => c.provider_name === value) ?? null;
        setNewHost(existing?.api_host ?? '');
        setNewModel(existing?.model_name ?? '');
        setNewApiKey('');
    };

    const canSave =
        !(selectedOption?.needsHost && !newHost.trim()) &&
        !(selectedOption?.needsKey && !newApiKey.trim() && !existingConfigForSelection);

    const handleSave = async () => {
        if (!canSave) return;
        setSaving(true);
        try {
            const res = await fetch('/api/settings/ai-providers', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    provider_name: newProvider,
                    api_key: newApiKey || undefined,
                    api_host: newHost || undefined,
                    model_name: newModel || undefined,
                }),
            });
            const body = await res.json();
            if (!res.ok) {
                showToast(body.error || 'Failed to save provider.', 'error');
                return;
            }
            showToast('Provider saved.', 'success');
            setAdding(false);
            setNewApiKey('');
            setNewHost('');
            setNewModel('');
            loadConfigs();
        } catch {
            showToast('Network error while saving provider.', 'error');
        } finally {
            setSaving(false);
        }
    };

    const handleActivate = async (id: string) => {
        setActingOn(id);
        try {
            const res = await fetch(`/api/settings/ai-providers/${id}/activate`, { method: 'POST' });
            if (!res.ok) {
                showToast('Failed to activate provider.', 'error');
                return;
            }
            loadConfigs();
        } catch {
            showToast('Network error while activating provider.', 'error');
        } finally {
            setActingOn(null);
        }
    };

    const handleTest = async (id: string) => {
        setActingOn(id);
        try {
            const res = await fetch(`/api/settings/ai-providers/${id}/test`, { method: 'POST' });
            const body = await res.json();
            if (!res.ok) {
                showToast('Test failed to run.', 'error');
                return;
            }
            showToast(
                body.data.healthy ? 'Provider is reachable.' : 'Provider did not respond.',
                body.data.healthy ? 'success' : 'error'
            );
        } catch {
            showToast('Network error while testing provider.', 'error');
        } finally {
            setActingOn(null);
        }
    };

    const handleRemove = async () => {
        if (!removeTarget) return;
        setRemoving(true);
        try {
            const res = await fetch(`/api/settings/ai-providers/${removeTarget.id}`, { method: 'DELETE' });
            if (!res.ok) {
                showToast('Failed to remove provider.', 'error');
                return;
            }
            showToast('Provider removed.', 'success');
            setRemoveTarget(null);
            loadConfigs();
        } catch {
            showToast('Network error while removing provider.', 'error');
        } finally {
            setRemoving(false);
        }
    };

    return (
        <div className="flex flex-col gap-6">
            <div>
                <h2 className="text-xl font-bold tracking-tight">AI Provider</h2>
                <p className="text-zinc-500 text-sm">
                    Choose what powers classification and AI responses. Nothing is required — with no
                    active provider, the system falls back to routing everything to a human.
                </p>
            </div>

            {configs === null ? (
                <div className="text-sm text-zinc-500 py-8 text-center">Loading…</div>
            ) : (
                <div className="flex flex-col gap-3">
                    {configs.length === 0 && !adding && (
                        <div className="flex flex-col items-center justify-center gap-3 py-16 border border-dashed border-zinc-800/50 rounded-2xl text-zinc-600">
                            <Cpu size={28} />
                            <span className="text-sm">No AI provider configured yet — everything routes to a human.</span>
                        </div>
                    )}

                    {configs.map((config) => (
                        <div
                            key={config.id}
                            className="flex items-center justify-between gap-4 p-4 rounded-xl border border-zinc-800/50 bg-zinc-900/30"
                        >
                            <div className="flex flex-col gap-0.5">
                                <div className="flex items-center gap-2">
                                    <span className="text-sm font-medium text-zinc-100">
                                        {providerLabel(config.provider_name)}
                                    </span>
                                    {config.is_active && (
                                        <span className="flex items-center gap-1 text-[10px] uppercase tracking-wide text-emerald-400 bg-emerald-500/10 px-1.5 py-0.5 rounded">
                                            <CheckCircle2 size={10} /> Active
                                        </span>
                                    )}
                                </div>
                                <span className="text-xs text-zinc-500">
                                    {config.model_name || 'default model'}
                                    {config.api_host ? ` · ${config.api_host}` : ''}
                                </span>
                            </div>
                            <div className="flex items-center gap-2">
                                <button
                                    onClick={() => handleTest(config.id)}
                                    disabled={actingOn === config.id}
                                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-300 border border-zinc-700 hover:bg-zinc-800 active:scale-[0.97] transition-all duration-150 disabled:opacity-50"
                                >
                                    <RefreshCw size={12} className={actingOn === config.id ? 'animate-spin' : ''} />
                                    Test
                                </button>
                                {!config.is_active && (
                                    <button
                                        onClick={() => handleActivate(config.id)}
                                        disabled={actingOn === config.id}
                                        className="px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-500 hover:bg-emerald-600 text-black active:scale-[0.97] transition-all duration-150 disabled:opacity-50"
                                    >
                                        Activate
                                    </button>
                                )}
                                <button
                                    onClick={() => setRemoveTarget(config)}
                                    disabled={actingOn === config.id}
                                    className="p-1.5 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 active:scale-[0.97] transition-all duration-150 disabled:opacity-50"
                                    aria-label={`Remove ${providerLabel(config.provider_name)}`}
                                >
                                    <Trash2 size={14} />
                                </button>
                            </div>
                        </div>
                    ))}

                    {adding ? (
                        <div className="flex flex-col gap-3 p-4 rounded-xl border border-zinc-800/50 bg-zinc-900/30">
                            <div className="flex flex-col gap-1.5">
                                <label className="text-xs text-zinc-500">Provider</label>
                                <select
                                    value={newProvider}
                                    onChange={(e) => handleProviderChange(e.target.value)}
                                    className="w-fit px-3 py-2 rounded-lg bg-zinc-900/50 border border-zinc-800 text-sm text-zinc-200"
                                >
                                    {PROVIDER_OPTIONS.map((option) => (
                                        <option key={option.value} value={option.value}>{option.label}</option>
                                    ))}
                                </select>
                            </div>
                            {selectedOption?.needsHost && (
                                <Field
                                    label="Host"
                                    placeholder="http://localhost:11434"
                                    value={newHost}
                                    onChange={(e) => setNewHost(e.target.value)}
                                />
                            )}
                            {selectedOption?.needsKey && (
                                <Field
                                    label={existingConfigForSelection ? 'API key (leave blank to keep the saved one)' : 'API key'}
                                    placeholder="API key"
                                    type="password"
                                    value={newApiKey}
                                    onChange={(e) => setNewApiKey(e.target.value)}
                                />
                            )}
                            <Field
                                label="Model override (optional)"
                                placeholder="Leave blank to use the default"
                                value={newModel}
                                onChange={(e) => setNewModel(e.target.value)}
                            />
                            <div className="flex items-center gap-2">
                                <button
                                    onClick={handleSave}
                                    disabled={saving || !canSave}
                                    className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 active:scale-[0.97] text-black font-bold text-sm transition-all duration-150 disabled:opacity-50"
                                >
                                    {saving ? 'Saving…' : 'Save'}
                                </button>
                                <button
                                    onClick={() => setAdding(false)}
                                    disabled={saving}
                                    className="px-4 py-2 rounded-xl text-zinc-400 hover:text-zinc-200 text-sm transition-all duration-150 disabled:opacity-50"
                                >
                                    Cancel
                                </button>
                            </div>
                        </div>
                    ) : (
                        <button
                            onClick={openAddForm}
                            className={cn(
                                'self-start px-4 py-2 rounded-xl text-sm font-medium border border-zinc-700 text-zinc-300 hover:bg-zinc-800 active:scale-[0.97] transition-all duration-150'
                            )}
                        >
                            Add Provider
                        </button>
                    )}
                </div>
            )}

            <ConfirmationDialog
                isOpen={removeTarget !== null}
                onClose={() => setRemoveTarget(null)}
                onConfirm={handleRemove}
                title="Remove this AI provider?"
                description={`This permanently deletes the saved ${removeTarget ? providerLabel(removeTarget.provider_name) : 'provider'} configuration, including its API key. This can't be undone.${removeTarget?.is_active ? ' It is currently active — removing it means the system falls back to routing everything to a human.' : ''}`}
                confirmLabel="Remove"
                variant="danger"
                isLoading={removing}
            />
        </div>
    );
}
```

- [ ] **Step 3: Typecheck and commit**

Run: `npx tsc --noEmit` — expected clean.

```bash
git add "app/(dashboard)/settings/ai/page.tsx" "app/(dashboard)/settings/layout.tsx"
git commit -m "feat(ai): add AI Provider settings page"
```

---

### Task 11: End-to-end verification

**Files:** none new — verification only.

- [ ] **Step 1: Run the full test suite**

Run: `find lib/ai -name "*.test.ts" | xargs node --test` (a bare directory argument does NOT trigger recursive discovery on this Node version — it's treated as a literal module path and fails with `MODULE_NOT_FOUND`; `find | xargs` is the pattern already used successfully by every implementer subagent in this plan for their own multi-file verification. Shell `**` glob expansion is unreliable across shells, so don't use that either.)
Expected: all tests across `noop.test.ts` (3), `mock.test.ts` (9), `validate-classification.test.ts` (12), `ollama.test.ts` (7), `gemini.test.ts` (7), `groq.test.ts` (7), `manager.test.ts` (11) pass — 56 total, 0 failures.

- [ ] **Step 2: Typecheck and lint**

Run: `npx tsc --noEmit` — expected clean.
Run: `npx eslint lib/ai app/api/settings/ai-providers "app/(dashboard)/settings/ai/page.tsx" "app/(dashboard)/settings/layout.tsx"` — expected clean.

- [ ] **Step 3: Manual browser pass**

With the dev server running: open Settings → AI Provider. Confirm the empty state ("No AI provider configured yet"). Click "Add Provider," pick Mock, save — confirm it appears as a card. Click "Test" — confirm a success toast (Mock's `healthCheck()` always returns `true`). Click "Activate" — confirm the "Active" badge appears. Add a second provider (e.g. Ollama with a host), confirm both cards exist and only one shows "Active." Remove one, confirm it disappears from the list.

- [ ] **Step 4: Verify the fallback guarantee directly**

Run a quick script (or Node REPL) confirming `classifyWithFallback` for a tenant with no active provider returns a `NoOpProvider` result rather than throwing — this is the core promise of the whole sub-project (§1 of the design doc) and deserves a direct check beyond the unit tests, against the real Prisma-backed `getActiveProvider` path.

- [ ] **Step 5: Report results** — no commit for this task (verification only).
