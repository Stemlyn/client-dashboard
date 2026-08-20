// lib/ai/providers/validate-classification.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateClassificationShape } from './validate-classification.ts';

function validObject() {
    return {
        phase: 'Leads', category: 'Sales Inquiry', priority: 'Medium',
        confidence_score: 0.9, detected_intent: 'purchase_interest',
        entities: {}, suggested_actions: [],
    };
}

test('validateClassificationShape: accepts a well-formed object without throwing', () => {
    assert.doesNotThrow(() => validateClassificationShape(validObject()));
});

test('validateClassificationShape: throws on null', () => {
    assert.throws(() => validateClassificationShape(null), /not a JSON object/);
});

test('validateClassificationShape: throws on a non-object', () => {
    assert.throws(() => validateClassificationShape('null'), /not a JSON object/);
});

test('validateClassificationShape: throws on an invalid phase', () => {
    assert.throws(() => validateClassificationShape({ ...validObject(), phase: 'Unknown' }), /invalid or missing "phase"/);
});

test('validateClassificationShape: throws on a missing category', () => {
    const obj: Record<string, unknown> = validObject();
    delete obj.category;
    assert.throws(() => validateClassificationShape(obj), /invalid or missing "category"/);
});

test('validateClassificationShape: throws on an invalid priority', () => {
    assert.throws(() => validateClassificationShape({ ...validObject(), priority: 'Urgent' }), /invalid or missing "priority"/);
});

test('validateClassificationShape: throws on a non-numeric confidence_score', () => {
    assert.throws(() => validateClassificationShape({ ...validObject(), confidence_score: 'high' }), /invalid or missing "confidence_score"/);
});

test('validateClassificationShape: throws on a missing detected_intent', () => {
    const obj: Record<string, unknown> = validObject();
    delete obj.detected_intent;
    assert.throws(() => validateClassificationShape(obj), /invalid or missing "detected_intent"/);
});

test('validateClassificationShape: throws on entities not being an object', () => {
    assert.throws(() => validateClassificationShape({ ...validObject(), entities: 'none' }), /invalid or missing "entities"/);
});

test('validateClassificationShape: throws on entities being an array instead of an object', () => {
    assert.throws(() => validateClassificationShape({ ...validObject(), entities: [] }), /invalid or missing "entities"/);
});

test('validateClassificationShape: throws on suggested_actions not being an array', () => {
    assert.throws(() => validateClassificationShape({ ...validObject(), suggested_actions: 'do something' }), /invalid or missing "suggested_actions"/);
});

test('validateClassificationShape: throws on suggested_actions containing non-string elements', () => {
    assert.throws(() => validateClassificationShape({ ...validObject(), suggested_actions: [1, 2, 3] }), /invalid or missing "suggested_actions"/);
});
