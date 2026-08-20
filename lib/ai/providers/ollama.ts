import type { AIProvider, IntakePayload, ClassificationResult } from '../interfaces';
import { validateClassificationShape } from './validate-classification.ts';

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

/**
 * Classifies via a locally-hosted Ollama model. Any failure — a non-OK
 * HTTP status, malformed JSON syntax, or valid JSON in the wrong shape —
 * is a thrown error, never a silently-wrong return value, so AIManager's
 * fallback to NoOpProvider (Task 8) actually triggers on every real
 * failure mode, not just the obvious ones.
 */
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
