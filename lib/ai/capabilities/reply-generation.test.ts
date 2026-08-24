import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateReply } from './reply-generation.ts';
import { MockProvider } from '../providers/mock.ts';
import { NoOpProvider } from '../providers/noop.ts';

const INPUT = {
    channel: 'EMAIL' as const,
    subject: null,
    content: 'What are your hours?',
    knowledge: [{ id: 'kb_1', title: 'Support Hours', content: 'We are open 9-5.' }],
};

test('generateReply: routes through the provider and returns a valid GenerationResult', async () => {
    const result = await generateReply(new MockProvider({ latencyMs: 0 }), INPUT);
    assert.ok(result.replyText.length > 0);
    assert.deepEqual(result.sourceKnowledgeIds, ['kb_1']);
});

test('generateReply: throws when the provider returns "null"', async () => {
    await assert.rejects(() => generateReply(new NoOpProvider(), INPUT));
});

test('generateReply: throws when claims are missing from an otherwise-valid response', async () => {
    const badProvider = { name: 'bad', execute: async () => JSON.stringify({ replyText: 'hi', sourceKnowledgeIds: ['kb_1'] }), healthCheck: async () => true };
    await assert.rejects(() => generateReply(badProvider, INPUT));
});

test('generateReply: throws when replyText is an empty string but sourceKnowledgeIds is non-empty (inconsistent output)', async () => {
    const badProvider = {
        name: 'bad',
        execute: async () => JSON.stringify({
            replyText: '',
            sourceKnowledgeIds: ['kb_1'],
            claims: { financialCommitment: false, refundPromise: false, discountOffer: false, legalCommitment: false, securityAction: false, contractChange: false },
        }),
        healthCheck: async () => true,
    };
    await assert.rejects(() => generateReply(badProvider, INPUT));
});

test('generateReply: passes capability "reply_generation" to the provider', async () => {
    let capturedCapability: string | undefined;
    const spyProvider = {
        name: 'spy',
        execute: async (req: { capability: string }) => {
            capturedCapability = req.capability;
            return JSON.stringify({ replyText: 'hi', sourceKnowledgeIds: ['kb_1'], claims: { financialCommitment: false, refundPromise: false, discountOffer: false, legalCommitment: false, securityAction: false, contractChange: false } });
        },
        healthCheck: async () => true,
    };
    await generateReply(spyProvider, INPUT);
    assert.equal(capturedCapability, 'reply_generation');
});
