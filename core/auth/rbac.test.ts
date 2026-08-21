// core/auth/rbac.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { requireRole, ForbiddenError } from './rbac.ts';

test('requireRole: does not throw when the role is in the allowed list', () => {
    assert.doesNotThrow(() => requireRole('SUPER_ADMIN', ['SUPER_ADMIN', 'ORG_ADMIN']));
});

test('requireRole: throws ForbiddenError when the role is not in the allowed list', () => {
    assert.throws(() => requireRole('DEPT_AGENT', ['SUPER_ADMIN']), ForbiddenError);
});

test('ForbiddenError: message names the roles that would have been allowed', () => {
    try {
        requireRole('DEPT_AGENT', ['SUPER_ADMIN', 'ORG_ADMIN']);
        assert.fail('expected requireRole to throw');
    } catch (error) {
        assert.ok(error instanceof ForbiddenError);
        assert.match(error.message, /SUPER_ADMIN/);
        assert.match(error.message, /ORG_ADMIN/);
    }
});
