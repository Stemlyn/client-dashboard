import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GeminiProvider } from './gemini.ts';
import type { IntakePayload } from '../interfaces.ts';

const payload: IntakePayload = {
    id: 'x', channel: 'form', sender: { id: 's1' },
    content: { raw_text: 'Our production database is down, please help urgently' },
    timestamp: new Date().toISOString(),
};

test('GeminiProvider: classify posts to the generateContent endpoint with the API key and parses the response', async (t) => {
    const originalFetch = global.fetch;
    let capturedUrl: string | undefined;
    global.fetch = (async (url: string) => {
        capturedUrl = url;
        return {
            ok: true,
            json: async () => ({
                candidates: [{
                    content: {
                        parts: [{
                            text: JSON.stringify({
                                phase: 'Support', category: 'Outage', priority: 'High',
                                confidence_score: 0.95, detected_intent: 'reporting_issue',
                                entities: { urgency_reason: 'production down' },
                                suggested_actions: ['Page on-call'],
                            }),
                        }],
                    },
                }],
            }),
        };
    }) as typeof fetch;
    t.after(() => { global.fetch = originalFetch; });

    const provider = new GeminiProvider({ apiKey: 'test-key', model: 'gemini-1.5-flash' });
    const result = await provider.classify(payload);

    assert.ok(capturedUrl?.includes('gemini-1.5-flash:generateContent'));
    assert.ok(capturedUrl?.includes('key=test-key'));
    assert.equal(result.phase, 'Support');
    assert.equal(result.priority, 'High');
    assert.equal(result.provider_meta.provider_name, 'gemini');
});

test('GeminiProvider: throws on a non-OK response', async (t) => {
    const originalFetch = global.fetch;
    global.fetch = (async () => ({ ok: false, status: 403, statusText: 'Forbidden' })) as unknown as typeof fetch;
    t.after(() => { global.fetch = originalFetch; });

    const provider = new GeminiProvider({ apiKey: 'bad-key' });
    await assert.rejects(() => provider.classify(payload), /Gemini request failed: 403/);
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

test('GeminiProvider: throws when the model returns syntactically valid but wrong-shaped JSON', async (t) => {
    const originalFetch = global.fetch;
    global.fetch = (async () => ({
        ok: true,
        json: async () => ({
            candidates: [{ content: { parts: [{ text: JSON.stringify({ foo: 'bar' }) }] } }],
        }),
    })) as unknown as typeof fetch;
    t.after(() => { global.fetch = originalFetch; });

    const provider = new GeminiProvider({ apiKey: 'test-key' });
    await assert.rejects(() => provider.classify(payload), /invalid or missing "phase"/);
});

test('GeminiProvider: throws when the model response text is malformed JSON', async (t) => {
    const originalFetch = global.fetch;
    global.fetch = (async () => ({
        ok: true,
        json: async () => ({
            candidates: [{ content: { parts: [{ text: '{not valid json' }] } }],
        }),
    })) as unknown as typeof fetch;
    t.after(() => { global.fetch = originalFetch; });

    const provider = new GeminiProvider({ apiKey: 'test-key' });
    await assert.rejects(() => provider.classify(payload));
});
