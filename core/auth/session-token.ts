// core/auth/session-token.ts
import { createHmac, timingSafeEqual } from 'crypto';

interface SessionPayload {
    userId: string;
    issuedAt: number;
}

function getSecret(): string {
    const secret = process.env.SESSION_SECRET;
    if (!secret) {
        throw new Error('SESSION_SECRET is not configured — cannot sign or verify session tokens');
    }
    return secret;
}

function sign(payloadB64: string, secret: string): string {
    return createHmac('sha256', secret).update(payloadB64, 'utf8').digest('hex');
}

/**
 * Signs a session token carrying userId — HMAC-SHA256 over a base64url
 * JSON payload, same primitive already used by
 * lib/whatsapp-webhook-verify.ts's signature check. No new dependency.
 */
export function signSessionToken(userId: string): string {
    const payload: SessionPayload = { userId, issuedAt: Date.now() };
    const payloadB64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const signature = sign(payloadB64, getSecret());
    return `${payloadB64}.${signature}`;
}

/**
 * Verifies a session token's signature and returns the userId, or null for
 * any invalid/tampered/malformed token — never throws for bad input, so
 * callers can treat a bad cookie the same as "not logged in."
 */
export function verifySessionToken(token: string): string | null {
    if (typeof token !== 'string' || !token || !token.includes('.')) return null;
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [payloadB64, providedSignature] = parts;
    if (!payloadB64 || !providedSignature) return null;

    let secret: string;
    try {
        secret = getSecret();
    } catch {
        return null;
    }

    const expectedSignature = sign(payloadB64, secret);
    const providedBuf = Buffer.from(providedSignature, 'hex');
    const expectedBuf = Buffer.from(expectedSignature, 'hex');
    if (providedBuf.length !== expectedBuf.length || !timingSafeEqual(providedBuf, expectedBuf)) {
        return null;
    }

    try {
        const payload: SessionPayload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
        return typeof payload.userId === 'string' && payload.userId.length > 0 ? payload.userId : null;
    } catch {
        return null;
    }
}
