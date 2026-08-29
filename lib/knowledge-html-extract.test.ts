// lib/knowledge-html-extract.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractTextFromHtml } from './knowledge-html-extract.ts';

test('extractTextFromHtml: pulls visible text and drops script/style/nav/footer/header', () => {
    const html = `
        <html>
          <head><title>Acme Support</title><style>.x{color:red}</style></head>
          <body>
            <header>Acme Inc</header>
            <nav><a href="/">Home</a><a href="/about">About</a></nav>
            <script>console.log('tracked');</script>
            <main><h1>Support Hours</h1><p>We are open 9am to 5pm, Monday to Friday.</p></main>
            <footer>Copyright 2026 Acme</footer>
          </body>
        </html>
    `;
    const result = extractTextFromHtml(html);
    assert.equal(result.title, 'Acme Support');
    assert.ok(result.text.includes('Support Hours'));
    assert.ok(result.text.includes('9am to 5pm'));
    assert.ok(!result.text.includes('Home'));
    assert.ok(!result.text.includes('tracked'));
    assert.ok(!result.text.includes('Copyright 2026 Acme'));
});

test('extractTextFromHtml: collapses runs of whitespace into single spaces', () => {
    const html = '<html><body><p>Line one.\n\n\n   Line   two.</p></body></html>';
    const result = extractTextFromHtml(html);
    assert.equal(result.text, 'Line one. Line two.');
});

test('extractTextFromHtml: a missing/empty title tag yields an empty string, not null/undefined', () => {
    const html = '<html><head></head><body><p>Hi.</p></body></html>';
    const result = extractTextFromHtml(html);
    assert.equal(result.title, '');
});
