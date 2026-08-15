import { prisma } from '@/lib/db';

/**
 * Role Change Session Management
 *
 * Validates that a user's role hasn't changed mid-session.
 * If role changes, the session is invalidated to prevent permission drift.
 */

/**
 * Validate that the user's role hasn't changed since session start
 * @throws Error if role has changed
 */
export async function validateRoleSnapshot(
    sessionUserId: string,
    sessionRole: string
): Promise<void> {
    const currentUser = await prisma.user.findUnique({
        where: { id: sessionUserId },
        select: { role: true },
    });

    if (!currentUser) {
        throw new Error('Failed to validate role');
    }

    if (currentUser.role !== sessionRole) {
        throw new Error('ROLE_CHANGED_LOGOUT_REQUIRED');
    }
}

/**
 * Check if role has changed without throwing
 * Returns true if role has changed
 */
export async function hasRoleChanged(
    sessionUserId: string,
    sessionRole: string
): Promise<boolean> {
    try {
        const currentUser = await prisma.user.findUnique({
            where: { id: sessionUserId },
            select: { role: true },
        });

        return currentUser?.role !== sessionRole;
    } catch (error) {
        console.error('Error checking role change:', error);
        return false;
    }
}

export default {
    validateRoleSnapshot,
    hasRoleChanged,
};
