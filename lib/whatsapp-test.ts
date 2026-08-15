const GRAPH_VERSION = 'v21.0';
const GRAPH_BASE = `https://graph.facebook.com/${GRAPH_VERSION}`;

export interface WhatsAppTestParams {
    phoneNumberId: string;
    accessToken: string;
}

export interface WhatsAppTestResult {
    success: boolean;
    error?: string;
    displayPhoneNumber?: string;
    verifiedName?: string;
}

/**
 * Proves a phone_number_id + access token pair is real by asking Meta for
 * that number's own profile — same "prove it before you save it" contract
 * as lib/imap-test.ts's testImapConnection, just over Graph API instead
 * of a raw IMAP LOGIN.
 */
export async function testWhatsAppConnection({ phoneNumberId, accessToken }: WhatsAppTestParams): Promise<WhatsAppTestResult> {
    try {
        const res = await fetch(`${GRAPH_BASE}/${phoneNumberId}?fields=display_phone_number,verified_name`, {
            headers: { Authorization: `Bearer ${accessToken}` },
        });
        const data = await res.json();

        if (!res.ok) {
            return { success: false, error: data?.error?.message ?? `Graph API returned ${res.status}` };
        }

        return {
            success: true,
            displayPhoneNumber: data.display_phone_number,
            verifiedName: data.verified_name,
        };
    } catch (error) {
        return { success: false, error: error instanceof Error ? error.message : 'Unknown error reaching Graph API' };
    }
}
