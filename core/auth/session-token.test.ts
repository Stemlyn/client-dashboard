// core/auth/session-token.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { signSessionToken, verifySessionToken } from './session-token.ts';

const originalSecret = process.env.SESSION_SECRET;

function withSecret(value: string, fn: () => void) {
    process.env.SESSION_SECRET = value;
    try { fn(); } finally { process.env.SESSION_SECRET = originalSecret; }
}

test('signSessionToken/verifySessionToken: round-trip returns the original userId', () => {
    withSecret('test-secret-at-least-32-bytes-long-xxxxxx', () => {
        const token = signSessionToken('user-123');
        assert.equal(verifySessionToken(token), 'user-123');
    });
});

test('verifySessionToken: tampered payload fails verification', () => {
    withSecret('test-secret-at-least-32-bytes-long-xxxxxx', () => {
        const token = signSessionToken('user-123');
        const [payload, signature] = token.split('.');
        const tamperedPayload = Buffer.from(JSON.stringify({ userId: 'user-999', issuedAt: Date.now() })).toString('base64url');
        assert.equal(verifySessionToken(`${tamperedPayload}.${signature}`), null);
        void payload;
    });
});

test('verifySessionToken: tampered signature fails verification', () => {
    withSecret('test-secret-at-least-32-bytes-long-xxxxxx', () => {
        const token = signSessionToken('user-123');
        const [payload] = token.split('.');
        assert.equal(verifySessionToken(`${payload}.0000000000000000000000000000000000000000000000000000000000000000`), null);
    });
});

test('verifySessionToken: malformed token (no dot separator) returns null, does not throw', () => {
    withSecret('test-secret-at-least-32-bytes-long-xxxxxx', () => {
        assert.equal(verifySessionToken('not-a-real-token'), null);
    });
});

test('verifySessionToken: empty string returns null', () => {
    withSecret('test-secret-at-least-32-bytes-long-xxxxxx', () => {
        assert.equal(verifySessionToken(''), null);
    });
});

test('signSessionToken: throws clearly if SESSION_SECRET is not configured', () => {
    withSecret('', () => {
        assert.throws(() => signSessionToken('user-123'), /SESSION_SECRET/);
    });
});

test('verifySessionToken: trailing garbage after a valid token is rejected, not silently ignored', () => {
    withSecret('test-secret-at-least-32-bytes-long-xxxxxx', () => {
        const token = signSessionToken('user-123');
        assert.equal(verifySessionToken(`${token}.anything`), null);
    });
});

test('verifySessionToken: non-string input returns null instead of throwing', () => {
    withSecret('test-secret-at-least-32-bytes-long-xxxxxx', () => {
        assert.equal(verifySessionToken(42 as unknown as string), null);
        assert.equal(verifySessionToken({} as unknown as string), null);
    });
});

test('verifySessionToken: empty-string userId in an otherwise validly-signed payload is rejected', () => {
    withSecret('test-secret-at-least-32-bytes-long-xxxxxx', () => {
        const secret = 'test-secret-at-least-32-bytes-long-xxxxxx';
        const payloadB64 = Buffer.from(JSON.stringify({ userId: '', issuedAt: Date.now() })).toString('base64url');
        const signature = createHmac('sha256', secret).update(payloadB64, 'utf8').digest('hex');
        assert.equal(verifySessionToken(`${payloadB64}.${signature}`), null);
    });
});
