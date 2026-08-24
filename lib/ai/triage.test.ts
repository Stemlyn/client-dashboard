// lib/ai/triage.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runAiTriage } from './triage.ts';
import type { KnowledgeRetriever } from './knowledge-retriever.ts';
import type { Classification } from './capabilities/risk-assessment.ts';
import type { GenerationResult } from './capabilities/reply-generation.ts';

const SAFE_CLASSIFICATION: Classification = {
    intent: 'SUPPORT', priority: 'LOW', sentiment: 'NEUTRAL', urgency: 'LOW',
    customerImpact: 'LOW', revenueRelevance: 'LOW', confidence: 0.9,
    risk: { level: 'LOW', criticality: 'LOW', financialCommitment: false, legalCommitment: false, securityAction: false, complaint: false, contractChange: false },
    provider_meta: { provider_name: 'fake', latency_ms: 1 },
};
const RISKY_CLASSIFICATION: Classification = { ...SAFE_CLASSIFICATION, risk: { ...SAFE_CLASSIFICATION.risk, complaint: true } };
const SAFE_GENERATION: GenerationResult = {
    replyText: 'We are open 9-5.', sourceKnowledgeIds: ['kb_1'],
    claims: { financialCommitment: false, refundPromise: false, discountOffer: false, legalCommitment: false, securityAction: false, contractChange: false },
};
const CLAIMY_GENERATION: GenerationResult = { ...SAFE_GENERATION, claims: { ...SAFE_GENERATION.claims, refundPromise: true } };

const retrieverWithKnowledge: KnowledgeRetriever = {
    retrieve: async () => [{ id: 'kb_1', title: 'Hours', content: '9-5' }],
};
const retrieverWithNoKnowledge: KnowledgeRetriever = {
    retrieve: async () => [],
};

const BASE_INPUT = { tenantId: 't1', channel: 'EMAIL' as const, subject: null, content: 'What are your hours?' };

test('runAiTriage: full autonomous path — safe classification, knowledge found, grounded reply, no claims', async () => {
    const result = await runAiTriage(
        { ...BASE_INPUT, retriever: retrieverWithKnowledge },
        { assessRisk: async () => SAFE_CLASSIFICATION, generateReply: async () => SAFE_GENERATION }
    );
    assert.equal(result.finalDecision, 'AUTONOMOUS');
});

test('runAiTriage: risk assessment unavailable (null from assessRisk) -> HUMAN_REQUIRED, no classification', async () => {
    const result = await runAiTriage(
        { ...BASE_INPUT, retriever: retrieverWithKnowledge },
        { assessRisk: async () => null, generateReply: async () => SAFE_GENERATION }
    );
    assert.equal(result.finalDecision, 'HUMAN_REQUIRED');
    assert.equal(result.reason, 'risk assessment unavailable');
    assert.equal(result.classification, null);
});

test('runAiTriage: policy gate #1 denies (complaint flag) -> HUMAN_REQUIRED, never calls generateReply', async () => {
    let generateReplyCalled = false;
    const result = await runAiTriage(
        { ...BASE_INPUT, retriever: retrieverWithKnowledge },
        { assessRisk: async () => RISKY_CLASSIFICATION, generateReply: async () => { generateReplyCalled = true; return SAFE_GENERATION; } }
    );
    assert.equal(result.finalDecision, 'HUMAN_REQUIRED');
    assert.equal(result.reason, 'complaint flag set');
    assert.equal(generateReplyCalled, false);
});

test('runAiTriage: no matching knowledge -> HUMAN_REQUIRED, never calls generateReply', async () => {
    let generateReplyCalled = false;
    const result = await runAiTriage(
        { ...BASE_INPUT, retriever: retrieverWithNoKnowledge },
        { assessRisk: async () => SAFE_CLASSIFICATION, generateReply: async () => { generateReplyCalled = true; return SAFE_GENERATION; } }
    );
    assert.equal(result.finalDecision, 'HUMAN_REQUIRED');
    assert.equal(result.reason, 'no matching approved knowledge found');
    assert.equal(generateReplyCalled, false);
});

test('runAiTriage: reply generation unavailable (null from generateReply) -> HUMAN_REQUIRED', async () => {
    const result = await runAiTriage(
        { ...BASE_INPUT, retriever: retrieverWithKnowledge },
        { assessRisk: async () => SAFE_CLASSIFICATION, generateReply: async () => null }
    );
    assert.equal(result.finalDecision, 'HUMAN_REQUIRED');
    assert.equal(result.reason, 'reply generation unavailable');
});

test('runAiTriage: grounding fails (cites an unapproved id) -> HUMAN_REQUIRED', async () => {
    const ungroundedGeneration: GenerationResult = { ...SAFE_GENERATION, sourceKnowledgeIds: ['kb_not_approved'] };
    const result = await runAiTriage(
        { ...BASE_INPUT, retriever: retrieverWithKnowledge },
        { assessRisk: async () => SAFE_CLASSIFICATION, generateReply: async () => ungroundedGeneration }
    );
    assert.equal(result.finalDecision, 'HUMAN_REQUIRED');
    assert.match(result.reason, /not approved knowledge/);
});

test('runAiTriage: policy gate #2 denies (refund promise claim) -> HUMAN_REQUIRED', async () => {
    const result = await runAiTriage(
        { ...BASE_INPUT, retriever: retrieverWithKnowledge },
        { assessRisk: async () => SAFE_CLASSIFICATION, generateReply: async () => CLAIMY_GENERATION }
    );
    assert.equal(result.finalDecision, 'HUMAN_REQUIRED');
    assert.equal(result.reason, 'reply promises a refund');
});
