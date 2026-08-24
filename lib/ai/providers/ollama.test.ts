import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OllamaProvider } from './ollama.ts';

test('OllamaProvider: execute() posts to /api/generate with the given prompts and returns raw text', async (t) => {
    const originalFetch = global.fetch;
    let capturedUrl: string | undefined;
    let capturedInit: RequestInit | undefined;
    global.fetch = (async (url: string, init?: RequestInit) => {
        capturedUrl = url;
        capturedInit = init;
        return {
            ok: true,
            json: async () => ({ response: 'raw model text' }),
        };
    }) as typeof fetch;
    t.after(() => { global.fetch = originalFetch; });

    const provider = new OllamaProvider({ host: 'http://test-host:11434', model: 'llama3.1:8b' });
    const result = await provider.execute({ capability: 'classification', systemPrompt: 'sys', userPrompt: 'usr' });

    assert.equal(capturedUrl, 'http://test-host:11434/api/generate');
    assert.equal(capturedInit?.method, 'POST');
    const body = JSON.parse(capturedInit?.body as string);
    assert.equal(body.model, 'llama3.1:8b');
    assert.equal(body.system, 'sys');
    assert.equal(body.prompt, 'usr');
    assert.equal(body.format, 'json');
    assert.equal(result, 'raw model text');
});

test('OllamaProvider: execute() never sees "capability" in the request it sends', async (t) => {
    const originalFetch = global.fetch;
    let capturedBody: unknown;
    global.fetch = (async (_url: string, init?: RequestInit) => {
        capturedBody = JSON.parse(init?.body as string);
        return { ok: true, json: async () => ({ response: '{}' }) };
    }) as typeof fetch;
    t.after(() => { global.fetch = originalFetch; });

    const provider = new OllamaProvider();
    await provider.execute({ capability: 'reply_generation', systemPrompt: 'sys', userPrompt: 'usr' });

    assert.equal((capturedBody as Record<string, unknown>).capability, undefined);
});

test('OllamaProvider: throws on a non-OK response', async (t) => {
    const originalFetch = global.fetch;
    global.fetch = (async () => ({ ok: false, status: 500, statusText: 'Internal Server Error' })) as unknown as typeof fetch;
    t.after(() => { global.fetch = originalFetch; });

    const provider = new OllamaProvider();
    await assert.rejects(() => provider.execute({ capability: 'classification', systemPrompt: 's', userPrompt: 'u' }), /Ollama request failed: 500/);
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
