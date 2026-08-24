import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GroqProvider } from './groq.ts';

test('GroqProvider: execute() posts to chat/completions with a bearer token and system+user messages', async (t) => {
    const originalFetch = global.fetch;
    let capturedUrl: string | undefined;
    let capturedHeaders: Record<string, string> | undefined;
    let capturedBody: unknown;
    global.fetch = (async (url: string, init?: RequestInit) => {
        capturedUrl = url;
        capturedHeaders = init?.headers as Record<string, string>;
        capturedBody = JSON.parse(init?.body as string);
        return {
            ok: true,
            json: async () => ({ choices: [{ message: { content: 'raw model text' } }] }),
        };
    }) as typeof fetch;
    t.after(() => { global.fetch = originalFetch; });

    const provider = new GroqProvider({ apiKey: 'test-key', model: 'llama-3.1-8b-instant' });
    const result = await provider.execute({ capability: 'classification', systemPrompt: 'sys', userPrompt: 'usr' });

    assert.equal(capturedUrl, 'https://api.groq.com/openai/v1/chat/completions');
    assert.equal(capturedHeaders?.Authorization, 'Bearer test-key');
    const body = capturedBody as { messages: { role: string; content: string }[]; response_format: { type: string } };
    assert.equal(body.messages[0].role, 'system');
    assert.equal(body.messages[0].content, 'sys');
    assert.equal(body.messages[1].role, 'user');
    assert.equal(body.messages[1].content, 'usr');
    assert.equal(body.response_format.type, 'json_object');
    assert.equal(result, 'raw model text');
});

test('GroqProvider: throws on a non-OK response', async (t) => {
    const originalFetch = global.fetch;
    global.fetch = (async () => ({ ok: false, status: 401, statusText: 'Unauthorized' })) as unknown as typeof fetch;
    t.after(() => { global.fetch = originalFetch; });

    const provider = new GroqProvider({ apiKey: 'bad-key' });
    await assert.rejects(() => provider.execute({ capability: 'classification', systemPrompt: 's', userPrompt: 'u' }), /Groq request failed: 401/);
});

test('GroqProvider: healthCheck returns false on network error instead of throwing', async (t) => {
    const originalFetch = global.fetch;
    global.fetch = (async () => { throw new Error('network down'); }) as typeof fetch;
    t.after(() => { global.fetch = originalFetch; });

    const provider = new GroqProvider({ apiKey: 'test-key' });
    assert.equal(await provider.healthCheck(), false);
});

test('GroqProvider: healthCheck hits the models endpoint with a bearer token', async (t) => {
    const originalFetch = global.fetch;
    let capturedUrl: string | undefined;
    let capturedHeaders: Record<string, string> | undefined;
    global.fetch = (async (url: string, init?: RequestInit) => {
        capturedUrl = url;
        capturedHeaders = init?.headers as Record<string, string>;
        return { ok: true };
    }) as typeof fetch;
    t.after(() => { global.fetch = originalFetch; });

    const provider = new GroqProvider({ apiKey: 'test-key' });
    assert.equal(await provider.healthCheck(), true);
    assert.equal(capturedUrl, 'https://api.groq.com/openai/v1/models');
    assert.equal(capturedHeaders?.Authorization, 'Bearer test-key');
});

test('GroqProvider: name is "groq"', () => {
    assert.equal(new GroqProvider({ apiKey: 'test-key' }).name, 'groq');
});
