import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NoOpProvider } from './noop.ts';

test('NoOpProvider: execute() returns a safe "no result" marker for any capability', async () => {
    const provider = new NoOpProvider();
    const result = await provider.execute({ capability: 'classification', systemPrompt: 's', userPrompt: 'u' });
    assert.equal(result, 'null');
});

test('NoOpProvider: execute() ignores capability — same marker for risk_assessment', async () => {
    const provider = new NoOpProvider();
    const result = await provider.execute({ capability: 'risk_assessment', systemPrompt: 's', userPrompt: 'u' });
    assert.equal(result, 'null');
});

test('NoOpProvider: execute() ignores capability — same marker for reply_generation', async () => {
    const provider = new NoOpProvider();
    const result = await provider.execute({ capability: 'reply_generation', systemPrompt: 's', userPrompt: 'u' });
    assert.equal(result, 'null');
});

test('NoOpProvider: name is "none"', () => {
    assert.equal(new NoOpProvider().name, 'none');
});

test('NoOpProvider: healthCheck reports unavailable, not healthy', async () => {
    assert.equal(await new NoOpProvider().healthCheck(), false);
});
