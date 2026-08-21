import { test } from 'node:test';
import assert from 'node:assert/strict';
import { signSessionToken } from './session-token.ts';
import { resolveSessionUser } from './session.ts';
import { prisma } from '../../lib/db.ts';

const originalSecret = process.env.SESSION_SECRET;
process.env.SESSION_SECRET = 'test-secret-at-least-32-bytes-long-xxxxxx';

test('resolveSessionUser: undefined cookie returns null', async () => {
    assert.equal(await resolveSessionUser(undefined), null);
});

test('resolveSessionUser: malformed token returns null', async () => {
    assert.equal(await resolveSessionUser('garbage'), null);
});

test('resolveSessionUser: valid token for a userId with no matching User row returns null', async () => {
    const token = signSessionToken('does-not-exist-in-db');
    assert.equal(await resolveSessionUser(token), null);
});

test('resolveSessionUser: valid token for a real user returns that User row', async (t) => {
    const testUser = await prisma.user.findFirst();
    if (!testUser) {
        t.skip('no seeded User row in this dev DB to test against');
        return;
    }
    const token = signSessionToken(testUser.id);
    const resolved = await resolveSessionUser(token);
    assert.ok(resolved);
    assert.equal(resolved.id, testUser.id);
});

process.env.SESSION_SECRET = originalSecret;
