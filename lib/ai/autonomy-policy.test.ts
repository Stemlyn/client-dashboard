// lib/ai/autonomy-policy.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decideFromClassification, decideFromGeneration } from './autonomy-policy.ts';
import type { Classification } from './capabilities/risk-assessment.ts';
import type { GenerationResult } from './capabilities/reply-generation.ts';

function baseClassification(overrides: Partial<Classification> = {}): Classification {
    return {
        intent: 'SUPPORT', priority: 'LOW', sentiment: 'NEUTRAL', urgency: 'LOW',
        customerImpact: 'LOW', revenueRelevance: 'LOW', confidence: 0.95,
        risk: {
            level: 'LOW', criticality: 'LOW', financialCommitment: false,
            legalCommitment: false, securityAction: false, complaint: false, contractChange: false,
        },
        // provider_meta was added to Classification after this fixture was
        // originally written (Task 9's audit-trail field) — not part of the
        // autonomy-policy logic under test, but required to satisfy the type.
        provider_meta: { provider_name: 'test', latency_ms: 0 },
        ...overrides,
    };
}

function baseGeneration(overrides: Partial<GenerationResult> = {}): GenerationResult {
    return {
        replyText: 'Our support hours are 9am-6pm IST.',
        sourceKnowledgeIds: ['kb_001'],
        claims: {
            financialCommitment: false, refundPromise: false, discountOffer: false,
            legalCommitment: false, securityAction: false, contractChange: false,
        },
        ...overrides,
    };
}

test('a safe low-risk FAQ is AUTONOMOUS', () => {
    const result = decideFromClassification(baseClassification());
    assert.equal(result.decision, 'AUTONOMOUS');
});

test('any complaint flag hard-denies regardless of confidence', () => {
    const c = baseClassification({ confidence: 0.99, risk: { ...baseClassification().risk, complaint: true } });
    const result = decideFromClassification(c);
    assert.equal(result.decision, 'HUMAN_REQUIRED');
    assert.match(result.reason, /complaint/i);
});

test('financial commitment risk hard-denies', () => {
    const c = baseClassification({ risk: { ...baseClassification().risk, financialCommitment: true } });
    assert.equal(decideFromClassification(c).decision, 'HUMAN_REQUIRED');
});

test('legal commitment risk hard-denies', () => {
    const c = baseClassification({ risk: { ...baseClassification().risk, legalCommitment: true } });
    assert.equal(decideFromClassification(c).decision, 'HUMAN_REQUIRED');
});

test('security action risk hard-denies', () => {
    const c = baseClassification({ risk: { ...baseClassification().risk, securityAction: true } });
    assert.equal(decideFromClassification(c).decision, 'HUMAN_REQUIRED');
});

test('contract change risk hard-denies', () => {
    const c = baseClassification({ risk: { ...baseClassification().risk, contractChange: true } });
    assert.equal(decideFromClassification(c).decision, 'HUMAN_REQUIRED');
});

test('CRITICAL priority hard-denies even with clean risk flags', () => {
    const c = baseClassification({ priority: 'CRITICAL' });
    assert.equal(decideFromClassification(c).decision, 'HUMAN_REQUIRED');
});

test('low confidence hard-denies', () => {
    const c = baseClassification({ confidence: 0.4 });
    assert.equal(decideFromClassification(c).decision, 'HUMAN_REQUIRED');
});

test('a clean generated reply grounded in knowledge is AUTONOMOUS', () => {
    const result = decideFromGeneration(baseGeneration());
    assert.equal(result.decision, 'AUTONOMOUS');
});

test('a reply with no source knowledge ids hard-denies (never answer ungrounded)', () => {
    const g = baseGeneration({ sourceKnowledgeIds: [] });
    const result = decideFromGeneration(g);
    assert.equal(result.decision, 'HUMAN_REQUIRED');
    assert.match(result.reason, /knowledge/i);
});

test('any true claim flag on the generated reply hard-denies, even if the input was clean', () => {
    const g = baseGeneration({ claims: { ...baseGeneration().claims, refundPromise: true } });
    assert.equal(decideFromGeneration(g).decision, 'HUMAN_REQUIRED');
});

test('compound hard-deny conditions on classification still resolve to HUMAN_REQUIRED', () => {
    const c = baseClassification({
        priority: 'CRITICAL',
        confidence: 0.1,
        risk: {
            ...baseClassification().risk,
            complaint: true,
            financialCommitment: true,
            legalCommitment: true,
        },
    });
    assert.equal(decideFromClassification(c).decision, 'HUMAN_REQUIRED');
});

test('compound hard-deny conditions on generation still resolve to HUMAN_REQUIRED', () => {
    const g = baseGeneration({
        sourceKnowledgeIds: [],
        claims: { ...baseGeneration().claims, refundPromise: true, securityAction: true },
    });
    assert.equal(decideFromGeneration(g).decision, 'HUMAN_REQUIRED');
});

test('confidence exactly at the threshold (0.8) is still eligible for AUTONOMOUS', () => {
    const c = baseClassification({ confidence: 0.8 });
    assert.equal(decideFromClassification(c).decision, 'AUTONOMOUS');
});

test('confidence just below the threshold denies', () => {
    const c = baseClassification({ confidence: 0.7999999 });
    assert.equal(decideFromClassification(c).decision, 'HUMAN_REQUIRED');
});

test('an ambiguous/malformed risk flag (not strictly false) fails closed to HUMAN_REQUIRED', () => {
    const c = baseClassification({
        risk: { ...baseClassification().risk, complaint: undefined as unknown as boolean },
    });
    assert.equal(decideFromClassification(c).decision, 'HUMAN_REQUIRED');
});

test('a classification produced by the Mock (development) provider hard-denies regardless of confidence — Mock output is fabricated, not real inference', () => {
    const c = baseClassification({
        confidence: 0.99,
        provider_meta: { provider_name: 'mock', latency_ms: 1 },
    });
    const result = decideFromClassification(c);
    assert.equal(result.decision, 'HUMAN_REQUIRED');
    assert.match(result.reason, /mock/i);
});

test('an unrecognized priority value fails closed to HUMAN_REQUIRED', () => {
    const c = baseClassification({ priority: 'UNKNOWN' as unknown as Classification['priority'] });
    assert.equal(decideFromClassification(c).decision, 'HUMAN_REQUIRED');
});

test('a non-finite confidence (NaN) fails closed to HUMAN_REQUIRED', () => {
    const c = baseClassification({ confidence: NaN });
    assert.equal(decideFromClassification(c).decision, 'HUMAN_REQUIRED');
});

test('an ambiguous/malformed claim flag (not strictly false) fails closed to HUMAN_REQUIRED', () => {
    const g = baseGeneration({
        claims: { ...baseGeneration().claims, refundPromise: undefined as unknown as boolean },
    });
    assert.equal(decideFromGeneration(g).decision, 'HUMAN_REQUIRED');
});
