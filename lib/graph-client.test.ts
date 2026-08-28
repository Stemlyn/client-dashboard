import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildGraphAuthConfig } from './graph-client.ts';

test('buildGraphAuthConfig: builds the correct MSAL authority URL from an Azure tenant id', () => {
    const config = buildGraphAuthConfig({
        azure_tenant_id: 'contoso-tenant-id',
        client_id: 'my-client-id',
        client_secret: 'my-client-secret',
    });
    assert.equal(config.auth.clientId, 'my-client-id');
    assert.equal(config.auth.clientSecret, 'my-client-secret');
    assert.equal(config.auth.authority, 'https://login.microsoftonline.com/contoso-tenant-id');
});
