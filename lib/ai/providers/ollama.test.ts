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
    let capturedInit: RequestInit | undefined;
    global.fetch = (async (url: string, init?: RequestInit) => {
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
    assert.equal(capturedInit?.method, 'POST');
    assert.equal((capturedInit?.headers as Record<string, string>)['Content-Type'], 'application/json');
    const capturedBody = JSON.parse(capturedInit?.body as string);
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
