import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assessRisk } from './risk-assessment.ts';
import { MockProvider } from '../providers/mock.ts';
import { NoOpProvider } from '../providers/noop.ts';

const INPUT = { channel: 'EMAIL' as const, subject: null, content: 'What are your support hours?' };

test('assessRisk: routes through the provider and returns a valid Classification', async () => {
    const result = await assessRisk(new MockProvider({ latencyMs: 0 }), INPUT);
    assert.equal(result.intent, 'SUPPORT');
    assert.equal(typeof result.confidence, 'number');
});

test('assessRisk: throws when the provider returns "null"', async () => {
    await assert.rejects(() => assessRisk(new NoOpProvider(), INPUT));
});

test('assessRisk: throws when the provider returns malformed JSON', async () => {
    const badProvider = { name: 'bad', execute: async () => '{not valid', healthCheck: async () => true };
    await assert.rejects(() => assessRisk(badProvider, INPUT));
});

test('assessRisk: throws when risk flags are missing from an otherwise-valid response', async () => {
    const badProvider = { name: 'bad', execute: async () => JSON.stringify({ intent: 'SUPPORT', priority: 'LOW', sentiment: 'NEUTRAL', urgency: 'LOW', customerImpact: 'LOW', revenueRelevance: 'LOW', confidence: 0.9 }), healthCheck: async () => true };
    await assert.rejects(() => assessRisk(badProvider, INPUT));
});

test('assessRisk: passes capability "risk_assessment" to the provider', async () => {
    let capturedCapability: string | undefined;
    const spyProvider = {
        name: 'spy',
        execute: async (req: { capability: string }) => {
            capturedCapability = req.capability;
            return JSON.stringify({ intent: 'SUPPORT', priority: 'LOW', sentiment: 'NEUTRAL', urgency: 'LOW', customerImpact: 'LOW', revenueRelevance: 'LOW', confidence: 0.9, risk: { level: 'LOW', criticality: 'LOW', financialCommitment: false, legalCommitment: false, securityAction: false, complaint: false, contractChange: false } });
        },
        healthCheck: async () => true,
    };
    await assessRisk(spyProvider, INPUT);
    assert.equal(capturedCapability, 'risk_assessment');
});
