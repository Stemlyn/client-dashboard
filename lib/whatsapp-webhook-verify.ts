import { createHmac, timingSafeEqual } from 'crypto';

/**
 * Verifies Meta's X-Hub-Signature-256 header against the raw webhook body,
 * using the App Secret (shared across every number under one Meta App —
 * an env var, not per-connection). Callers must pass the exact raw bytes
 * Meta signed (request.text(), never a re-serialized JSON.stringify of the
 * parsed body) or this will always fail.
 */
export function verifyWebhookSignature(rawBody: string, signatureHeader: string | null): boolean {
    const appSecret = process.env.WHATSAPP_APP_SECRET;
    if (!appSecret || !signatureHeader) return false;

    const prefix = 'sha256=';
    if (!signatureHeader.startsWith(prefix)) return false;
    const provided = signatureHeader.slice(prefix.length);

    const expected = createHmac('sha256', appSecret).update(rawBody, 'utf8').digest('hex');

    const providedBuf = Buffer.from(provided, 'hex');
    const expectedBuf = Buffer.from(expected, 'hex');
    if (providedBuf.length !== expectedBuf.length) return false;

    return timingSafeEqual(providedBuf, expectedBuf);
}

/**
 * Handles the one-time GET verification handshake Meta performs when you
 * register the webhook callback URL in the App dashboard. Returns the
 * challenge to echo back on success, or null if the request should be
 * rejected (mode/token mismatch, or the token isn't configured yet).
 */
export function verifyWebhookChallenge(
    mode: string | null,
    token: string | null,
    challenge: string | null
): string | null {
    const expectedToken = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN;
    if (!expectedToken || !challenge) return null;
    if (mode !== 'subscribe') return null;
    if (token !== expectedToken) return null;
    return challenge;
}
