import type { AIProvider, ModelExecutionRequest } from '../interfaces';

const DEFAULT_MODEL = 'gemini-1.5-flash';

interface GeminiOptions {
    apiKey: string;
    model?: string;
}

/**
 * Normalized model execution over Google Gemini. Takes a system prompt
 * and a user prompt, sends them via Gemini's systemInstruction/contents
 * shape, returns the raw response text unparsed.
 */
export class GeminiProvider implements AIProvider {
    readonly name = 'gemini';
    private readonly apiKey: string;
    private readonly model: string;

    constructor(options: GeminiOptions) {
        this.apiKey = options.apiKey;
        this.model = options.model ?? DEFAULT_MODEL;
    }

    async execute(request: ModelExecutionRequest): Promise<string> {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${this.model}:generateContent?key=${this.apiKey}`;
        const response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                contents: [{ parts: [{ text: request.userPrompt }] }],
                systemInstruction: { parts: [{ text: request.systemPrompt }] },
                generationConfig: { responseMimeType: 'application/json' },
            }),
        });

        if (!response.ok) {
            throw new Error(`Gemini request failed: ${response.status} ${response.statusText}`);
        }

        const body = await response.json();
        return body.candidates[0].content.parts[0].text;
    }

    async healthCheck(): Promise<boolean> {
        try {
            const url = `https://generativelanguage.googleapis.com/v1beta/models/${this.model}?key=${this.apiKey}`;
            const response = await fetch(url);
            return response.ok;
        } catch {
            return false;
        }
    }
}
