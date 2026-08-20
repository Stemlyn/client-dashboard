import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MockProvider } from './mock.ts';
import type { IntakePayload } from '../interfaces.ts';

function payload(text: string): IntakePayload {
    return {
        id: 'x',
        channel: 'email',
        sender: { id: 's1' },
        content: { raw_text: text },
        timestamp: new Date().toISOString(),
    };
}

test('MockProvider: same input twice returns the same classification', async () => {
    const provider = new MockProvider({ latencyMs: 0 });
    const first = await provider.classify(payload('I want a demo of your pricing'));
    const second = await provider.classify(payload('I want a demo of your pricing'));
    assert.equal(first.phase, second.phase);
    assert.equal(first.category, second.category);
    assert.equal(first.priority, second.priority);
});

test('MockProvider: sales keywords route to Leads', async () => {
    const provider = new MockProvider({ latencyMs: 0 });
    const result = await provider.classify(payload('Can I get a demo and pricing quote?'));
    assert.equal(result.phase, 'Leads');
    assert.equal(result.category, 'Sales Inquiry');
});

test('MockProvider: bug/complaint keywords route to Support', async () => {
    const provider = new MockProvider({ latencyMs: 0 });
    const result = await provider.classify(payload('Your app is broken, I found a bug'));
    assert.equal(result.phase, 'Support');
    assert.equal(result.category, 'Bug Report');
});

test('MockProvider: career keywords route to General Communications', async () => {
    const provider = new MockProvider({ latencyMs: 0 });
    const result = await provider.classify(
        payload('I would like to apply for the open position, please find my resume attached')
    );
    assert.equal(result.phase, 'General Communications');
    assert.equal(result.category, 'HR/Careers');
    assert.equal(result.priority, 'Low');
});

test('MockProvider: careers keywords take priority over sales keywords when both match', async () => {
    const provider = new MockProvider({ latencyMs: 0 });
    const result = await provider.classify(payload('I want to apply for this position, and also get a demo of your pricing'));
    assert.equal(result.phase, 'General Communications');
    assert.equal(result.category, 'HR/Careers');
});

test('MockProvider: unmatched content falls back to Support/General Inquiry', async () => {
    const provider = new MockProvider({ latencyMs: 0 });
    const result = await provider.classify(payload('Hello, just checking in'));
    assert.equal(result.phase, 'Support');
    assert.equal(result.category, 'General Inquiry');
    assert.equal(result.priority, 'Low');
});

test('MockProvider: urgency keyword forces High priority regardless of phase', async () => {
    const provider = new MockProvider({ latencyMs: 0 });
    const result = await provider.classify(payload('URGENT: the site is down, this is critical'));
    assert.equal(result.priority, 'High');
    assert.equal(result.entities.urgency_reason, 'Detected urgency keyword in message');
});

test('MockProvider: honors configured latencyMs', async () => {
    const provider = new MockProvider({ latencyMs: 50 });
    const start = Date.now();
    const result = await provider.classify(payload('test'));
    const elapsed = Date.now() - start;
    assert.ok(elapsed >= 50, `expected at least 50ms elapsed, got ${elapsed}`);
    assert.ok(result.provider_meta.latency_ms >= 50);
});

test('MockProvider: name is "mock", healthCheck is always true', async () => {
    const provider = new MockProvider();
    assert.equal(provider.name, 'mock');
    assert.equal(await provider.healthCheck(), true);
});
