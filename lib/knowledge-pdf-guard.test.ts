// lib/knowledge-pdf-guard.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validatePdfUpload, InvalidPdfUploadError } from './knowledge-pdf-guard.ts';

test('validatePdfUpload: rejects a non-PDF mime type', () => {
    assert.throws(() => validatePdfUpload({ size: 1000, type: 'image/png' }), InvalidPdfUploadError);
});

test('validatePdfUpload: rejects a file over 15MB', () => {
    assert.throws(() => validatePdfUpload({ size: 16 * 1024 * 1024, type: 'application/pdf' }), InvalidPdfUploadError);
});

test('validatePdfUpload: rejects an empty file', () => {
    assert.throws(() => validatePdfUpload({ size: 0, type: 'application/pdf' }), InvalidPdfUploadError);
});

test('validatePdfUpload: allows a normal PDF within the size limit', () => {
    assert.doesNotThrow(() => validatePdfUpload({ size: 2 * 1024 * 1024, type: 'application/pdf' }));
});

test('validatePdfUpload: allows a file exactly at the 15MB limit', () => {
    assert.doesNotThrow(() => validatePdfUpload({ size: 15 * 1024 * 1024, type: 'application/pdf' }));
});
