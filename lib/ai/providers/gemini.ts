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
