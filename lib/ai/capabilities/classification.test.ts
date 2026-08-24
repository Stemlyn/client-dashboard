import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify } from './classification.ts';
import { MockProvider } from '../providers/mock.ts';
import { NoOpProvider } from '../providers/noop.ts';

const PAYLOAD = {
    id: 'x',
    channel: 'email' as const,
    sender: { id: 's1' },
    content: { raw_text: 'I would like a demo and pricing' },
    timestamp: new Date().toISOString(),
};

test('classify: routes through the provider and returns a valid ClassificationResult', async () => {
    const result = await classify(new MockProvider({ latencyMs: 0 }), PAYLOAD);
    assert.equal(result.phase, 'Leads');
    assert.equal(result.provider_meta.provider_name, 'mock');
});

test('classify: throws when the provider returns "null" (NoOp/failure marker)', async () => {
    await assert.rejects(() => classify(new NoOpProvider(), PAYLOAD));
});

test('classify: throws when the provider returns malformed JSON', async () => {
    const badProvider = { name: 'bad', execute: async () => '{not valid json', healthCheck: async () => true };
    await assert.rejects(() => classify(badProvider, PAYLOAD));
});

test('classify: throws when the provider returns syntactically valid but wrong-shaped JSON', async () => {
    const badProvider = { name: 'bad', execute: async () => JSON.stringify({ foo: 'bar' }), healthCheck: async () => true };
    await assert.rejects(() => classify(badProvider, PAYLOAD), /invalid or missing "phase"/);
});

test('classify: passes capability "classification" to the provider', async () => {
    let capturedCapability: string | undefined;
    const spyProvider = {
        name: 'spy',
        execute: async (req: { capability: string }) => { capturedCapability = req.capability; return JSON.stringify({ phase: 'Support', category: 'x', priority: 'Low', confidence_score: 0.5, detected_intent: 'x', entities: {}, suggested_actions: [] }); },
        healthCheck: async () => true,
    };
    await classify(spyProvider, PAYLOAD);
    assert.equal(capturedCapability, 'classification');
});
