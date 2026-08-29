import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarizeKnowledge } from './knowledge-summarization.ts';
import { MockProvider } from '../providers/mock.ts';
import { NoOpProvider } from '../providers/noop.ts';

test('summarizeKnowledge: throws when the provider returns "null"', async () => {
    await assert.rejects(() => summarizeKnowledge(new NoOpProvider(), { rawText: 'Some raw text.' }));
});

test('summarizeKnowledge: throws when "summary" is missing from an otherwise-valid response', async () => {
    const badProvider = { name: 'bad', execute: async () => JSON.stringify({}), healthCheck: async () => true };
    await assert.rejects(() => summarizeKnowledge(badProvider, { rawText: 'text' }));
});

test('summarizeKnowledge: throws when "summary" is present but not a string', async () => {
    const badProvider = { name: 'bad', execute: async () => JSON.stringify({ summary: 42 }), healthCheck: async () => true };
    await assert.rejects(() => summarizeKnowledge(badProvider, { rawText: 'text' }));
});

test('summarizeKnowledge: returns the summary from a valid response', async () => {
    const provider = { name: 'stub', execute: async () => JSON.stringify({ summary: 'Condensed facts.' }), healthCheck: async () => true };
    const result = await summarizeKnowledge(provider, { rawText: 'Raw long text about pricing and hours.' });
    assert.equal(result.summary, 'Condensed facts.');
});

test('summarizeKnowledge: passes capability "knowledge_summarization" to the provider', async () => {
    let capturedCapability: string | undefined;
    const spyProvider = {
        name: 'spy',
        execute: async (req: { capability: string }) => {
            capturedCapability = req.capability;
            return JSON.stringify({ summary: 'x' });
        },
        healthCheck: async () => true,
    };
    await summarizeKnowledge(spyProvider, { rawText: 'text' });
    assert.equal(capturedCapability, 'knowledge_summarization');
});

test('summarizeKnowledge: works end-to-end through MockProvider', async () => {
    const result = await summarizeKnowledge(new MockProvider({ latencyMs: 0 }), { rawText: 'We are open 9-5. Pricing starts at $10/mo.' });
    assert.equal(typeof result.summary, 'string');
    assert.ok(result.summary.length > 0);
});
