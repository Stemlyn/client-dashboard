// lib/ai/validate-reply.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateReplyGrounding } from './validate-reply.ts';
import type { GenerationResult } from './capabilities/reply-generation.ts';

function baseGeneration(overrides: Partial<GenerationResult> = {}): GenerationResult {
    return {
        replyText: 'Our hours are 9am-6pm.',
        sourceKnowledgeIds: ['kb_1'],
        claims: { financialCommitment: false, refundPromise: false, discountOffer: false, legalCommitment: false, securityAction: false, contractChange: false },
        ...overrides,
    };
}

test('accepts a reply whose cited ids are all approved', () => {
    const result = validateReplyGrounding(baseGeneration(), new Set(['kb_1', 'kb_2']));
    assert.equal(result.valid, true);
});

test('rejects a reply citing an id that is not approved', () => {
    const result = validateReplyGrounding(baseGeneration({ sourceKnowledgeIds: ['kb_1', 'kb_999'] }), new Set(['kb_1']));
    assert.equal(result.valid, false);
    assert.match(result.reason!, /not.*approved/i);
});

test('rejects a reply with no cited sources', () => {
    const result = validateReplyGrounding(baseGeneration({ sourceKnowledgeIds: [] }), new Set(['kb_1']));
    assert.equal(result.valid, false);
    assert.match(result.reason!, /no.*sources|sources/i);
});

test('rejects a reply that is too long', () => {
    const result = validateReplyGrounding(baseGeneration({ replyText: 'x'.repeat(3000) }), new Set(['kb_1']));
    assert.equal(result.valid, false);
    assert.match(result.reason!, /length/i);
});

test('accepts a reply exactly at the max length boundary (2000 chars)', () => {
    const result = validateReplyGrounding(baseGeneration({ replyText: 'x'.repeat(2000) }), new Set(['kb_1']));
    assert.equal(result.valid, true);
});

test('rejects a reply one character over the max length boundary (2001 chars)', () => {
    const result = validateReplyGrounding(baseGeneration({ replyText: 'x'.repeat(2001) }), new Set(['kb_1']));
    assert.equal(result.valid, false);
    assert.match(result.reason!, /length/i);
});
