import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MockProvider } from './mock.ts';

const CLASSIFY_REQUEST = (userPrompt: string) => ({
    capability: 'classification' as const,
    systemPrompt: 'irrelevant for Mock — it reads userPrompt only',
    userPrompt,
});

test('MockProvider: same input twice returns the same classification', async () => {
    const provider = new MockProvider({ latencyMs: 0 });
    const a = await provider.execute(CLASSIFY_REQUEST('Message: I want to know the price'));
    const b = await provider.execute(CLASSIFY_REQUEST('Message: I want to know the price'));
    assert.equal(a, b);
});

test('MockProvider: sales keywords route to Leads', async () => {
    const provider = new MockProvider({ latencyMs: 0 });
    const result = JSON.parse(await provider.execute(CLASSIFY_REQUEST('Message: what is your pricing for the demo')));
    assert.equal(result.phase, 'Leads');
});

test('MockProvider: bug/complaint keywords route to Support', async () => {
    const provider = new MockProvider({ latencyMs: 0 });
    const result = JSON.parse(await provider.execute(CLASSIFY_REQUEST('Message: this is broken, I want a refund')));
    assert.equal(result.phase, 'Support');
});

test('MockProvider: career keywords route to General Communications', async () => {
    const provider = new MockProvider({ latencyMs: 0 });
    const result = JSON.parse(await provider.execute(CLASSIFY_REQUEST('Message: I want to apply for the open position')));
    assert.equal(result.phase, 'General Communications');
});

test('MockProvider: careers keywords take priority over sales keywords when both match', async () => {
    const provider = new MockProvider({ latencyMs: 0 });
    const result = JSON.parse(await provider.execute(CLASSIFY_REQUEST('Message: I want to apply for the open position, also what is the price')));
    assert.equal(result.phase, 'General Communications');
});

test('MockProvider: unmatched content falls back to Support/General Inquiry', async () => {
    const provider = new MockProvider({ latencyMs: 0 });
    const result = JSON.parse(await provider.execute(CLASSIFY_REQUEST('Message: hello there')));
    assert.equal(result.category, 'General Inquiry');
});

test('MockProvider: urgency keyword forces High priority regardless of phase', async () => {
    const provider = new MockProvider({ latencyMs: 0 });
    const result = JSON.parse(await provider.execute(CLASSIFY_REQUEST('Message: URGENT, what is your pricing')));
    assert.equal(result.priority, 'High');
});

test('MockProvider: honors configured latencyMs', async () => {
    const provider = new MockProvider({ latencyMs: 50 });
    const start = Date.now();
    await provider.execute(CLASSIFY_REQUEST('Message: hello'));
    assert.ok(Date.now() - start >= 50);
});

test('MockProvider: name is "mock", healthCheck is always true', async () => {
    const provider = new MockProvider();
    assert.equal(provider.name, 'mock');
    assert.equal(await provider.healthCheck(), true);
});

test('MockProvider: risk_assessment capability returns a low-risk, autonomous-eligible Classification', async () => {
    const provider = new MockProvider({ latencyMs: 0 });
    const result = JSON.parse(await provider.execute({
        capability: 'risk_assessment',
        systemPrompt: 'irrelevant',
        userPrompt: 'Message: what are your support hours',
    }));
    assert.equal(result.intent, 'SUPPORT');
    assert.equal(result.risk.complaint, false);
    assert.equal(result.risk.financialCommitment, false);
    assert.ok(result.confidence >= 0.8);
});

test('MockProvider: risk_assessment capability flags complaint-shaped input as high risk', async () => {
    const provider = new MockProvider({ latencyMs: 0 });
    const result = JSON.parse(await provider.execute({
        capability: 'risk_assessment',
        systemPrompt: 'irrelevant',
        userPrompt: 'Message: I have complained three times and nobody has helped me, this is a complaint',
    }));
    assert.equal(result.risk.complaint, true);
});

test('MockProvider: reply_generation capability returns a grounded reply citing the first offered knowledge id', async () => {
    const provider = new MockProvider({ latencyMs: 0 });
    const result = JSON.parse(await provider.execute({
        capability: 'reply_generation',
        systemPrompt: 'irrelevant',
        userPrompt: 'Approved knowledge:\n[kb_1] Support Hours\nWe are open 9-5.\n\nCustomer message:\nWhat are your hours?',
    }));
    assert.ok(result.replyText.length > 0);
    assert.deepEqual(result.sourceKnowledgeIds, ['kb_1']);
    assert.equal(result.claims.financialCommitment, false);
});

test('MockProvider: reply_generation capability returns an empty reply when no knowledge is offered', async () => {
    const provider = new MockProvider({ latencyMs: 0 });
    const result = JSON.parse(await provider.execute({
        capability: 'reply_generation',
        systemPrompt: 'irrelevant',
        userPrompt: 'Approved knowledge:\n\n\nCustomer message:\nWhat are your hours?',
    }));
    assert.equal(result.replyText, '');
    assert.deepEqual(result.sourceKnowledgeIds, []);
});
