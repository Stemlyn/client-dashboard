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
