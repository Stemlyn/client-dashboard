// lib/ai/knowledge-retriever.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scoreKnowledgeMatch } from './knowledge-retriever.ts';

test('scoreKnowledgeMatch scores higher for more shared words', () => {
    const item = { id: 'kb_1', title: 'Support hours', content: 'Our support team is available 9am-6pm.', category: 'hours' };
    const highScore = scoreKnowledgeMatch(item, 'what are your support hours');
    const lowScore = scoreKnowledgeMatch(item, 'do you offer a discount');
    assert.ok(highScore > lowScore);
});

test('scoreKnowledgeMatch is case-insensitive', () => {
    const item = { id: 'kb_1', title: 'Support Hours', content: 'Available 9am-6pm.', category: 'hours' };
    assert.equal(scoreKnowledgeMatch(item, 'SUPPORT HOURS'), scoreKnowledgeMatch(item, 'support hours'));
});
