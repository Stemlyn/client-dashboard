import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GroqProvider } from './groq.ts';
import type { IntakePayload } from '../interfaces.ts';

const payload: IntakePayload = {
    id: 'x', channel: 'whatsapp', sender: { id: 's1' },
    content: { raw_text: 'I would like to apply for the open marketing role' },
    timestamp: new Date().toISOString(),
};

test('GroqProvider: classify posts to chat/completions with a bearer token and parses the response', async (t) => {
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
            json: async () => ({
                choices: [{
                    message: {
                        content: JSON.stringify({
                            phase: 'General Communications', category: 'HR/Careers', priority: 'Low',
                            confidence_score: 0.88, detected_intent: 'job_application',
                            entities: {}, suggested_actions: ['Forward to HR'],
                        }),
                    },
                }],
            }),
        };
    }) as typeof fetch;
    t.after(() => { global.fetch = originalFetch; });

    const provider = new GroqProvider({ apiKey: 'test-key', model: 'llama-3.1-8b-instant' });
    const result = await provider.classify(payload);

    assert.equal(capturedUrl, 'https://api.groq.com/openai/v1/chat/completions');
    assert.equal(capturedHeaders?.Authorization, 'Bearer test-key');
    assert.equal((capturedBody as { response_format: { type: string } }).response_format.type, 'json_object');
    assert.equal(result.phase, 'General Communications');
    assert.equal(result.provider_meta.provider_name, 'groq');
});

test('GroqProvider: throws on a non-OK response', async (t) => {
    const originalFetch = global.fetch;
    global.fetch = (async () => ({ ok: false, status: 401, statusText: 'Unauthorized' })) as unknown as typeof fetch;
    t.after(() => { global.fetch = originalFetch; });

    const provider = new GroqProvider({ apiKey: 'bad-key' });
    await assert.rejects(() => provider.classify(payload), /Groq request failed: 401/);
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

test('GroqProvider: throws when the model returns syntactically valid but wrong-shaped JSON', async (t) => {
    const originalFetch = global.fetch;
    global.fetch = (async () => ({
        ok: true,
        json: async () => ({
            choices: [{ message: { content: JSON.stringify({ foo: 'bar' }) } }],
        }),
    })) as unknown as typeof fetch;
    t.after(() => { global.fetch = originalFetch; });

    const provider = new GroqProvider({ apiKey: 'test-key' });
    await assert.rejects(() => provider.classify(payload), /invalid or missing "phase"/);
});

test('GroqProvider: throws when the model response content is malformed JSON', async (t) => {
    const originalFetch = global.fetch;
    global.fetch = (async () => ({
        ok: true,
        json: async () => ({
            choices: [{ message: { content: '{not valid json' } }],
        }),
    })) as unknown as typeof fetch;
    t.after(() => { global.fetch = originalFetch; });

    const provider = new GroqProvider({ apiKey: 'test-key' });
    await assert.rejects(() => provider.classify(payload));
});
