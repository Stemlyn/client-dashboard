// core/auth/rbac.ts

export class ForbiddenError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'ForbiddenError';
    }
}

/**
 * Throws ForbiddenError if role isn't in allowed. Pure, no I/O — route
 * handlers catch ForbiddenError and translate it to a 403 response.
 */
export function requireRole(role: string, allowed: string[]): void {
    if (!allowed.includes(role)) {
        throw new ForbiddenError(`Requires one of: ${allowed.join(', ')}`);
    }
}
