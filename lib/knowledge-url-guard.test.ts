// lib/knowledge-url-guard.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertSafeUrl, UnsafeUrlError } from './knowledge-url-guard.ts';

test('assertSafeUrl: rejects a non-http(s) scheme', async () => {
    await assert.rejects(() => assertSafeUrl('file:///etc/passwd'), UnsafeUrlError);
});

test('assertSafeUrl: rejects a malformed URL', async () => {
    await assert.rejects(() => assertSafeUrl('not a url'), UnsafeUrlError);
});

test('assertSafeUrl: rejects "localhost"', async () => {
    await assert.rejects(() => assertSafeUrl('http://localhost/'), UnsafeUrlError);
});

test('assertSafeUrl: rejects a loopback IP literal (127.0.0.1)', async () => {
    await assert.rejects(() => assertSafeUrl('http://127.0.0.1/'), UnsafeUrlError);
});

test('assertSafeUrl: rejects a private 10.x IP literal', async () => {
    await assert.rejects(() => assertSafeUrl('http://10.0.0.5/'), UnsafeUrlError);
});

test('assertSafeUrl: rejects a private 172.16-31.x IP literal', async () => {
    await assert.rejects(() => assertSafeUrl('http://172.20.3.4/'), UnsafeUrlError);
});

test('assertSafeUrl: rejects a private 192.168.x IP literal', async () => {
    await assert.rejects(() => assertSafeUrl('http://192.168.1.1/'), UnsafeUrlError);
});

test('assertSafeUrl: rejects the cloud metadata IP literal (169.254.169.254)', async () => {
    await assert.rejects(() => assertSafeUrl('http://169.254.169.254/'), UnsafeUrlError);
});

test('assertSafeUrl: rejects the IPv6 loopback literal', async () => {
    await assert.rejects(() => assertSafeUrl('http://[::1]/'), UnsafeUrlError);
});

test('assertSafeUrl: allows a normal public IP literal and returns a parsed URL', async () => {
    const url = await assertSafeUrl('http://8.8.8.8/some-page');
    assert.equal(url.hostname, '8.8.8.8');
    assert.equal(url.pathname, '/some-page');
});
