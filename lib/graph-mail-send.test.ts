import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildGraphSendMailBody } from './graph-mail-send.ts';

test('buildGraphSendMailBody: maps a plain SendEmailParams into the Graph sendMail request body', () => {
    const body = buildGraphSendMailBody({
        to: 'customer@example.com',
        subject: 'Re: Camera not recording',
        text: 'We are looking into this.',
    });
    assert.deepEqual(body, {
        message: {
            subject: 'Re: Camera not recording',
            body: { contentType: 'Text', content: 'We are looking into this.' },
            toRecipients: [{ emailAddress: { address: 'customer@example.com' } }],
        },
        saveToSentItems: true,
    });
});

test('buildGraphSendMailBody: prefers html body when provided, and includes cc/bcc when set', () => {
    const body = buildGraphSendMailBody({
        to: 'customer@example.com',
        cc: 'manager@example.com',
        bcc: 'audit@example.com',
        subject: 'Re: Invoice',
        text: 'plain fallback',
        html: '<p>Here is your invoice.</p>',
    });
    assert.equal(body.message.body.contentType, 'HTML');
    assert.equal(body.message.body.content, '<p>Here is your invoice.</p>');
    assert.deepEqual(body.message.ccRecipients, [{ emailAddress: { address: 'manager@example.com' } }]);
    assert.deepEqual(body.message.bccRecipients, [{ emailAddress: { address: 'audit@example.com' } }]);
});
