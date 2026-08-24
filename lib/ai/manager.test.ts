import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildProvider, classifyWithProvider, assessRiskWithProvider, generateReplyWithProvider } from './manager.ts';
import type { AIProvider, IntakePayload } from './interfaces.ts';

const payload: IntakePayload = {
    id: 'x', channel: 'email', sender: { id: 's1' },
    content: { raw_text: 'test message' },
    timestamp: new Date().toISOString(),
};

const EXPECTED_NOOP_RESULT = {
    phase: 'General Communications',
    category: 'unclassified',
    priority: 'Medium',
    confidence_score: 0,
    detected_intent: 'unknown',
    entities: {},
    suggested_actions: ['Route to a human for review'],
    provider_meta: { provider_name: 'none', latency_ms: 0 },
};

test('buildProvider: null config returns NoOpProvider', () => {
    assert.equal(buildProvider(null).name, 'none');
});

test('buildProvider: unknown provider_name returns NoOpProvider', () => {
    assert.equal(
        buildProvider({ provider_name: 'unknown-thing', encrypted_api_key: null, api_host: null, model_name: null }).name,
        'none'
    );
});

test('buildProvider: "mock" returns MockProvider', () => {
    assert.equal(
        buildProvider({ provider_name: 'mock', encrypted_api_key: null, api_host: null, model_name: null }).name,
        'mock'
    );
});

test('buildProvider: "ollama" returns OllamaProvider', () => {
    assert.equal(
        buildProvider({ provider_name: 'ollama', encrypted_api_key: null, api_host: 'http://x:11434', model_name: 'llama3.1:8b' }).name,
        'ollama'
    );
});

test('buildProvider: "gemini" without an api key falls back to NoOpProvider rather than crash', () => {
    assert.equal(
        buildProvider({ provider_name: 'gemini', encrypted_api_key: null, api_host: null, model_name: null }).name,
        'none'
    );
});

test('buildProvider: "groq" without an api key falls back to NoOpProvider rather than crash', () => {
    assert.equal(
        buildProvider({ provider_name: 'groq', encrypted_api_key: null, api_host: null, model_name: null }).name,
        'none'
    );
});

test('buildProvider: "gemini" with a corrupted stored key falls back to NoOpProvider rather than throw', () => {
    assert.equal(
        buildProvider({ provider_name: 'gemini', encrypted_api_key: 'not-a-valid-encrypted-string', api_host: null, model_name: null }).name,
        'none'
    );
});

test('buildProvider: "groq" with a corrupted stored key falls back to NoOpProvider rather than throw', () => {
    assert.equal(
        buildProvider({ provider_name: 'groq', encrypted_api_key: 'not-a-valid-encrypted-string', api_host: null, model_name: null }).name,
        'none'
    );
});

test('classifyWithProvider: returns the real provider result on success', async () => {
    const fakeProvider: AIProvider = {
        name: 'fake',
        execute: async () => JSON.stringify({
            phase: 'Leads', category: 'Sales Inquiry', priority: 'Medium', confidence_score: 0.9,
            detected_intent: 'purchase_interest', entities: {}, suggested_actions: [],
        }),
        healthCheck: async () => true,
    };
    const result = await classifyWithProvider(fakeProvider, payload);
    assert.equal(result.phase, 'Leads');
    assert.equal(result.category, 'Sales Inquiry');
    assert.equal(result.priority, 'Medium');
    assert.equal(result.confidence_score, 0.9);
    assert.equal(result.detected_intent, 'purchase_interest');
    assert.deepEqual(result.entities, {});
    assert.deepEqual(result.suggested_actions, []);
    assert.equal(result.provider_meta.provider_name, 'fake');
});

test('classifyWithProvider: falls back to NoOp result when the provider throws', async () => {
    const throwingProvider: AIProvider = {
        name: 'broken',
        execute: async () => { throw new Error('provider exploded'); },
        healthCheck: async () => false,
    };
    const result = await classifyWithProvider(throwingProvider, payload);
    assert.deepEqual(result, EXPECTED_NOOP_RESULT);
});

test('classifyWithProvider: falls back to NoOp result when the provider exceeds the timeout', async () => {
    const slowProvider: AIProvider = {
        name: 'slow',
        execute: () => new Promise((resolve) => setTimeout(() => resolve('{}'), 200)),
        healthCheck: async () => true,
    };
    const result = await classifyWithProvider(slowProvider, payload, 20);
    assert.deepEqual(result, EXPECTED_NOOP_RESULT);
});

test('assessRiskWithProvider: returns the real Classification on success', async () => {
    const rawModelOutput = {
        intent: 'SUPPORT', priority: 'LOW', sentiment: 'NEUTRAL',
        urgency: 'LOW', customerImpact: 'LOW', revenueRelevance: 'LOW',
        confidence: 0.9,
        risk: { level: 'LOW', criticality: 'LOW', financialCommitment: false, legalCommitment: false, securityAction: false, complaint: false, contractChange: false },
    };
    const fakeProvider: AIProvider = {
        name: 'fake',
        execute: async () => JSON.stringify(rawModelOutput),
        healthCheck: async () => true,
    };
    const result = await assessRiskWithProvider(fakeProvider, { channel: 'EMAIL', subject: null, content: 'test' });
    assert.equal(result?.intent, 'SUPPORT');
    assert.equal(result?.confidence, 0.9);
    assert.deepEqual(result?.risk, rawModelOutput.risk);
    assert.equal(result?.provider_meta.provider_name, 'fake');
});

test('assessRiskWithProvider: returns null (not a thrown error) when the provider throws', async () => {
    const throwingProvider: AIProvider = {
        name: 'broken',
        execute: async () => { throw new Error('provider exploded'); },
        healthCheck: async () => false,
    };
    const result = await assessRiskWithProvider(throwingProvider, { channel: 'EMAIL', subject: null, content: 'test' });
    assert.equal(result, null);
});

test('assessRiskWithProvider: returns null when the provider exceeds the timeout', async () => {
    const slowProvider: AIProvider = {
        name: 'slow',
        execute: () => new Promise((resolve) => setTimeout(() => resolve('{}'), 200)),
        healthCheck: async () => true,
    };
    const result = await assessRiskWithProvider(slowProvider, { channel: 'EMAIL', subject: null, content: 'test' }, 20);
    assert.equal(result, null);
});

test('generateReplyWithProvider: returns the real GenerationResult on success', async () => {
    const fakeGeneration = {
        replyText: 'We are open 9-5.',
        sourceKnowledgeIds: ['kb_1'],
        claims: { financialCommitment: false, refundPromise: false, discountOffer: false, legalCommitment: false, securityAction: false, contractChange: false },
    };
    const fakeProvider: AIProvider = {
        name: 'fake',
        execute: async () => JSON.stringify(fakeGeneration),
        healthCheck: async () => true,
    };
    const result = await generateReplyWithProvider(fakeProvider, { channel: 'EMAIL', subject: null, content: 'test', knowledge: [{ id: 'kb_1', title: 'Hours', content: '9-5' }] });
    assert.deepEqual(result, fakeGeneration);
});

test('generateReplyWithProvider: returns null (not a thrown error) when the provider throws', async () => {
    const throwingProvider: AIProvider = {
        name: 'broken',
        execute: async () => { throw new Error('provider exploded'); },
        healthCheck: async () => false,
    };
    const result = await generateReplyWithProvider(throwingProvider, { channel: 'EMAIL', subject: null, content: 'test', knowledge: [] });
    assert.equal(result, null);
});

test('generateReplyWithProvider: returns null when the provider exceeds the timeout', async () => {
    const slowProvider: AIProvider = {
        name: 'slow',
        execute: () => new Promise((resolve) => setTimeout(() => resolve('{}'), 200)),
        healthCheck: async () => true,
    };
    const result = await generateReplyWithProvider(slowProvider, { channel: 'EMAIL', subject: null, content: 'test', knowledge: [] }, 20);
    assert.equal(result, null);
});
