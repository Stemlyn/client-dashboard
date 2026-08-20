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
