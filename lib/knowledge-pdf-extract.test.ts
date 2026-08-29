// lib/knowledge-pdf-extract.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractTextFromPdf } from './knowledge-pdf-extract.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE_PATH = path.join(__dirname, 'fixtures', 'knowledge-pdf-sample.pdf');

test('extractTextFromPdf: extracts real text from a real PDF', async () => {
    const buffer = await readFile(FIXTURE_PATH);
    const text = await extractTextFromPdf(buffer);
    assert.ok(text.includes('Hello World from a test PDF.'));
});
