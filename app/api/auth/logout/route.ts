import { clearSession } from '@/core/auth/session';

/**
 * POST /api/auth/logout
 *
 * Clears the session cookie. No auth check needed — clearing an already-
 * absent or invalid cookie is harmless.
 */
export async function POST() {
    await clearSession();
    return Response.json({ success: true });
}
