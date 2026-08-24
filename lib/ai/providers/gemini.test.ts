import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GeminiProvider } from './gemini.ts';

test('GeminiProvider: execute() posts to generateContent with system+user prompts and returns raw text', async (t) => {
    const originalFetch = global.fetch;
    let capturedUrl: string | undefined;
    let capturedBody: Record<string, unknown> | undefined;
    global.fetch = (async (url: string, init?: RequestInit) => {
        capturedUrl = url;
        capturedBody = JSON.parse(init?.body as string);
        return {
            ok: true,
            json: async () => ({
                candidates: [{ content: { parts: [{ text: 'raw model text' }] } }],
            }),
        };
    }) as typeof fetch;
    t.after(() => { global.fetch = originalFetch; });

    const provider = new GeminiProvider({ apiKey: 'test-key', model: 'gemini-1.5-flash' });
    const result = await provider.execute({ capability: 'classification', systemPrompt: 'sys', userPrompt: 'usr' });

    assert.ok(capturedUrl?.includes('gemini-1.5-flash:generateContent'));
    assert.ok(capturedUrl?.includes('key=test-key'));
    assert.equal((capturedBody?.systemInstruction as { parts: { text: string }[] }).parts[0].text, 'sys');
    assert.equal((capturedBody?.contents as { parts: { text: string }[] }[])[0].parts[0].text, 'usr');
    assert.equal(result, 'raw model text');
});

test('GeminiProvider: throws on a non-OK response', async (t) => {
    const originalFetch = global.fetch;
    global.fetch = (async () => ({ ok: false, status: 403, statusText: 'Forbidden' })) as unknown as typeof fetch;
    t.after(() => { global.fetch = originalFetch; });

    const provider = new GeminiProvider({ apiKey: 'bad-key' });
    await assert.rejects(() => provider.execute({ capability: 'classification', systemPrompt: 's', userPrompt: 'u' }), /Gemini request failed: 403/);
});

test('GeminiProvider: healthCheck returns false on network error instead of throwing', async (t) => {
    const originalFetch = global.fetch;
    global.fetch = (async () => { throw new Error('network down'); }) as typeof fetch;
    t.after(() => { global.fetch = originalFetch; });

    const provider = new GeminiProvider({ apiKey: 'test-key' });
    assert.equal(await provider.healthCheck(), false);
});

test('GeminiProvider: healthCheck hits the model metadata endpoint, not generateContent', async (t) => {
    const originalFetch = global.fetch;
    let capturedUrl: string | undefined;
    global.fetch = (async (url: string) => { capturedUrl = url; return { ok: true }; }) as typeof fetch;
    t.after(() => { global.fetch = originalFetch; });

    const provider = new GeminiProvider({ apiKey: 'test-key', model: 'gemini-1.5-flash' });
    assert.equal(await provider.healthCheck(), true);
    assert.ok(capturedUrl?.includes('gemini-1.5-flash'));
    assert.ok(capturedUrl?.includes('key=test-key'));
    assert.ok(!capturedUrl?.includes(':generateContent'));
});

test('GeminiProvider: name is "gemini"', () => {
    assert.equal(new GeminiProvider({ apiKey: 'test-key' }).name, 'gemini');
});
