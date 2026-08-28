import { ConfidentialClientApplication, type Configuration } from '@azure/msal-node';
import { prisma } from './db.ts';
import { decryptSecret } from './crypto.ts';

const GRAPH_DEFAULT_SCOPE = 'https://graph.microsoft.com/.default';

/**
 * Pure, no I/O — separated from getGraphToken so the MSAL config shape
 * itself is unit-testable without a real Azure tenant.
 */
export function buildGraphAuthConfig(creds: { azure_tenant_id: string; client_id: string; client_secret: string }): Configuration {
    return {
        auth: {
            clientId: creds.client_id,
            authority: `https://login.microsoftonline.com/${creds.azure_tenant_id}`,
            clientSecret: creds.client_secret,
        },
    };
}

// One ConfidentialClientApplication per tenant, reused across calls so
// MSAL's own internal token cache actually gets hit instead of acquiring
// a fresh token on every single call.
const clientsByTenant = new Map<string, ConfidentialClientApplication>();

/**
 * App-only (client-credentials) access token for Microsoft Graph, scoped
 * to this tenant's stored Azure AD app registration. Throws if no
 * registration exists or if Azure rejects the credentials — callers
 * (graph-mail-poll.ts, graph-mail-send.ts) are expected to catch and
 * surface that as a connection-level error, same as a bad IMAP password
 * surfaces today.
 */
export async function getGraphToken(tenantId: string): Promise<string> {
    const registration = await prisma.microsoftAppRegistration.findUnique({ where: { tenant_id: tenantId } });
    if (!registration) {
        throw new Error('No Microsoft App Registration configured for this tenant');
    }

    let client = clientsByTenant.get(tenantId);
    if (!client) {
        client = new ConfidentialClientApplication(
            buildGraphAuthConfig({
                azure_tenant_id: registration.azure_tenant_id,
                client_id: registration.client_id,
                client_secret: decryptSecret(registration.client_secret_encrypted),
            })
        );
        clientsByTenant.set(tenantId, client);
    }

    const result = await client.acquireTokenByClientCredential({ scopes: [GRAPH_DEFAULT_SCOPE] });
    if (!result?.accessToken) {
        throw new Error('Azure AD did not return an access token');
    }
    return result.accessToken;
}

/**
 * Called whenever a tenant's stored client secret changes (Task 4's save
 * handler) — an in-memory ConfidentialClientApplication built from the
 * old secret would otherwise keep being reused until process restart.
 */
export function invalidateGraphClient(tenantId: string): void {
    clientsByTenant.delete(tenantId);
}
