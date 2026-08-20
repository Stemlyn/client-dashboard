import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NoOpProvider } from './noop.ts';

test('NoOpProvider: always returns the same safe fallback result', async () => {
    const provider = new NoOpProvider();
    const result = await provider.classify({
        id: 'x', channel: 'email',
        sender: { id: 's1' },
        content: { raw_text: 'anything at all' },
        timestamp: new Date().toISOString(),
    });
    assert.deepEqual(result, {
        phase: 'General Communications',
        category: 'unclassified',
        priority: 'Medium',
        confidence_score: 0,
        detected_intent: 'unknown',
        entities: {},
        suggested_actions: ['Route to a human for review'],
        provider_meta: { provider_name: 'none', latency_ms: 0 },
    });
});

test('NoOpProvider: name is "none"', () => {
    assert.equal(new NoOpProvider().name, 'none');
});

test('NoOpProvider: healthCheck reports unavailable, not healthy', async () => {
    assert.equal(await new NoOpProvider().healthCheck(), false);
});
