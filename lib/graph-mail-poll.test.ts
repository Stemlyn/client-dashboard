import { test } from 'node:test';
import assert from 'node:assert/strict';
import { graphMessageToIngestParams } from './graph-mail-poll.ts';

test('graphMessageToIngestParams: maps a plain-text Graph message correctly', () => {
    const message = {
        internetMessageId: '<abc123@contoso.com>',
        conversationId: 'AAQkAGI2...',
        subject: 'Camera not recording',
        from: { emailAddress: { address: 'customer@example.com', name: 'A Customer' } },
        body: { contentType: 'text', content: 'The camera stopped recording last night.' },
        receivedDateTime: '2026-08-27T10:00:00Z',
    };
    const result = graphMessageToIngestParams(message, 'support@aitsun.in');

    assert.equal(result.external_message_id, '<abc123@contoso.com>');
    assert.equal(result.external_thread_id, 'AAQkAGI2...');
    assert.equal(result.subject, 'Camera not recording');
    assert.equal(result.content, 'The camera stopped recording last night.');
    assert.equal(result.content_html, null);
    assert.equal(result.from_address, 'customer@example.com');
    assert.equal(result.from_name, 'A Customer');
    assert.equal(result.source, 'support@aitsun.in');
});

test('graphMessageToIngestParams: an HTML message maps to content_html, and content becomes the stripped text', () => {
    const message = {
        internetMessageId: '<def456@contoso.com>',
        conversationId: 'AAQkAGI3...',
        subject: 'Invoice question',
        from: { emailAddress: { address: 'billing@example.com', name: null } },
        body: { contentType: 'html', content: '<p>Where is my <b>invoice</b>?</p>' },
        receivedDateTime: '2026-08-27T11:00:00Z',
    };
    const result = graphMessageToIngestParams(message, 'info@aitsun.in');

    assert.equal(result.content_html, '<p>Where is my <b>invoice</b>?</p>');
    // lib/html.ts's stripHtml() (server-side branch, already used by
    // lib/imap-poll.ts) replaces each tag with a space before collapsing
    // whitespace, so the closing </b> leaves a space before the "?".
    assert.equal(result.content, 'Where is my invoice ?');
    assert.equal(result.from_name, null);
});

test('graphMessageToIngestParams: a message with no from address maps from_address/from_name to null, not throw', () => {
    const message = {
        internetMessageId: '<ghi789@contoso.com>',
        conversationId: 'AAQkAGI4...',
        subject: null,
        from: null,
        body: { contentType: 'text', content: '' },
        receivedDateTime: '2026-08-27T12:00:00Z',
    };
    const result = graphMessageToIngestParams(message, 'support@aitsun.in');

    assert.equal(result.from_address, null);
    assert.equal(result.from_name, null);
    assert.equal(result.subject, null);
});
