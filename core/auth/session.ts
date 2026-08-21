import { prisma } from '../../lib/db.ts';
import type { User } from '@prisma/client';
import { signSessionToken, verifySessionToken } from './session-token.ts';

export const SESSION_COOKIE = 'demo_session';

/**
 * Pure(r) core: given a cookie value, resolves it to a real User row or
 * null. Split out from getSessionUser() so it's testable without a Next.js
 * request context — same pure/impure split as lib/ai/manager.ts's
 * buildProvider vs getActiveProvider.
 */
export async function resolveSessionUser(cookieValue: string | undefined): Promise<User | null> {
    if (!cookieValue) return null;
    const userId = verifySessionToken(cookieValue);
    if (!userId) return null;
    return prisma.user.findUnique({ where: { id: userId } });
}

/**
 * Signs a session for userId and sets it as the session cookie.
 *
 * `next/headers` is imported dynamically (not at module top-level) so that
 * loading this module — e.g. to unit-test resolveSessionUser() above with
 * plain `node --test` — never requires Next.js's request-context module
 * resolution for `cookies()`. Only the impure functions that actually need
 * a request context pay for it, and only when they're called.
 */
export async function setSession(userId: string) {
    const { cookies } = await import('next/headers');
    const cookieStore = await cookies();
    cookieStore.set(SESSION_COOKIE, signSessionToken(userId), {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        maxAge: 60 * 60 * 24,
        path: '/',
    });
}

/**
 * Reads the current request's session cookie and resolves it to a real
 * User row, or null if there's no session, it's invalid/tampered, or the
 * user it names no longer exists. Every route that needs "who is making
 * this request" calls this — never reads the cookie or an env var itself.
 */
export async function getSessionUser(): Promise<User | null> {
    const { cookies } = await import('next/headers');
    const cookieStore = await cookies();
    return resolveSessionUser(cookieStore.get(SESSION_COOKIE)?.value);
}

export async function clearSession() {
    const { cookies } = await import('next/headers');
    const cookieStore = await cookies();
    cookieStore.delete(SESSION_COOKIE);
}
