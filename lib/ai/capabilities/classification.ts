import type { AIProvider, IntakePayload, ClassificationResult } from '../interfaces';

const VALID_PHASES = new Set(['Leads', 'Support', 'General Communications']);
const VALID_PRIORITIES = new Set(['Low', 'Medium', 'High']);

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

function buildUserPrompt(payload: IntakePayload): string {
    const parts = [`Channel: ${payload.channel}`];
    if (payload.content.subject) parts.push(`Subject: ${payload.content.subject}`);
    parts.push(`Message: ${payload.content.raw_text}`);
    return parts.join('\n');
}

function validateShape(parsed: unknown): asserts parsed is Omit<ClassificationResult, 'provider_meta'> {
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

/**
 * The one canonical classification prompt — replaces the 3 near-identical
 * copies that used to live inside ollama.ts/gemini.ts/groq.ts (they had
 * already drifted from each other). Throws on any failure (provider error,
 * malformed JSON, wrong shape) — never returns a silently-wrong result —
 * so AIManager's fallback to NoOp's result actually triggers on every real
 * failure mode.
 */
export async function classify(provider: AIProvider, payload: IntakePayload): Promise<ClassificationResult> {
    const start = Date.now();
    const raw = await provider.execute({
        capability: 'classification',
        systemPrompt: SYSTEM_PROMPT,
        userPrompt: buildUserPrompt(payload),
    });

    const parsed = JSON.parse(raw);
    validateShape(parsed);

    return {
        ...parsed,
        provider_meta: {
            provider_name: provider.name,
            model_name: undefined,
            latency_ms: Date.now() - start,
        },
    };
}
