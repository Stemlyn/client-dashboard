import type { AIProvider, ModelExecutionRequest } from '../interfaces';

const DEFAULT_HOST = 'http://localhost:11434';
const DEFAULT_MODEL = 'llama3.1:8b';

interface OllamaOptions {
    host?: string;
    model?: string;
}

/**
 * Normalized model execution over a locally-hosted Ollama instance. This
 * class has no idea what STEMLYN is asking for — it takes a system
 * prompt and a user prompt, sends them to Ollama's own /api/generate
 * shape, and returns the raw response text unparsed. All prompt
 * construction and response-shape validation live in
 * lib/ai/capabilities/ now, not here.
 */
export class OllamaProvider implements AIProvider {
    readonly name = 'ollama';
    private readonly host: string;
    private readonly model: string;

    constructor(options: OllamaOptions = {}) {
        this.host = options.host ?? DEFAULT_HOST;
        this.model = options.model ?? DEFAULT_MODEL;
    }

    async execute(request: ModelExecutionRequest): Promise<string> {
        const response = await fetch(`${this.host}/api/generate`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                model: this.model,
                system: request.systemPrompt,
                prompt: request.userPrompt,
                format: 'json',
                stream: false,
            }),
        });

        if (!response.ok) {
            throw new Error(`Ollama request failed: ${response.status} ${response.statusText}`);
        }

        const body = await response.json();
        return body.response;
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
