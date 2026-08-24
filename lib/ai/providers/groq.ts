import type { AIProvider, ModelExecutionRequest } from '../interfaces';

const DEFAULT_MODEL = 'llama-3.1-8b-instant';
const API_BASE = 'https://api.groq.com/openai/v1';

interface GroqOptions {
    apiKey: string;
    model?: string;
}

/**
 * Normalized model execution over Groq Cloud. Takes a system prompt and
 * a user prompt, sends them as an OpenAI-compatible chat-completions
 * request, returns the raw response text unparsed.
 */
export class GroqProvider implements AIProvider {
    readonly name = 'groq';
    private readonly apiKey: string;
    private readonly model: string;

    constructor(options: GroqOptions) {
        this.apiKey = options.apiKey;
        this.model = options.model ?? DEFAULT_MODEL;
    }

    async execute(request: ModelExecutionRequest): Promise<string> {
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
                    { role: 'system', content: request.systemPrompt },
                    { role: 'user', content: request.userPrompt },
                ],
            }),
        });

        if (!response.ok) {
            throw new Error(`Groq request failed: ${response.status} ${response.statusText}`);
        }

        const body = await response.json();
        return body.choices[0].message.content;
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
