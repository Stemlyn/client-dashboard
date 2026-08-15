import bcrypt from 'bcryptjs';
import { randomInt, randomBytes } from 'crypto';
import { prisma } from '@/lib/db';

const CODE_TTL_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 5;

/** Cryptographically secure — Math.random() is not safe for anything used as a credential. */
export function generateCode(): string {
    return String(randomInt(100000, 1000000));
}

/**
 * Creates a fresh one-time code for a (user, purpose) pair, invalidating
 * any prior pending code for that same pair first — only the most recent
 * code is ever valid. Returns the plaintext code so the caller can send it
 * (only the bcrypt hash is ever persisted).
 */
export async function createVerificationCode(userId: string, purpose: string, target?: string | null): Promise<string> {
    const code = generateCode();
    const codeHash = await bcrypt.hash(code, 10);

    await prisma.$transaction([
        prisma.verificationCode.deleteMany({ where: { user_id: userId, purpose } }),
        prisma.verificationCode.create({
            data: {
                user_id: userId,
                purpose,
                target: target ?? null,
                code_hash: codeHash,
                expires_at: new Date(Date.now() + CODE_TTL_MS),
            },
        }),
    ]);

    return code;
}

/**
 * Issues a long opaque token for a (user, purpose) pair instead of a
 * human-typed 6-digit code — used to bridge two steps of a flow (e.g.
 * "code verified" → "now set a new password") without making the user
 * re-prove control of their inbox, while still expiring, being single-use,
 * and never existing in plaintext in the database, same as generateCode().
 */
export async function createOpaqueToken(userId: string, purpose: string): Promise<string> {
    const token = randomBytes(32).toString('hex');
    const codeHash = await bcrypt.hash(token, 10);

    await prisma.$transaction([
        prisma.verificationCode.deleteMany({ where: { user_id: userId, purpose } }),
        prisma.verificationCode.create({
            data: {
                user_id: userId,
                purpose,
                code_hash: codeHash,
                expires_at: new Date(Date.now() + CODE_TTL_MS),
            },
        }),
    ]);

    return token;
}

export interface ConsumeResult {
    ok: boolean;
    error?: string;
    status?: number;
    target?: string | null;
}

/**
 * Validates a submitted code against the most recent pending code for a
 * (user, purpose) pair. Always single-use: the code is deleted whether
 * validation succeeds or the code turned out to be expired, so a stale
 * code can never be retried. A 6-digit code is only ~1M possibilities, so
 * failed attempts are counted and the code is burned after MAX_ATTEMPTS —
 * without this, the 10-minute TTL window is brute-forceable.
 */
export async function consumeVerificationCode(userId: string, purpose: string, code: string): Promise<ConsumeResult> {
    const pending = await prisma.verificationCode.findFirst({
        where: { user_id: userId, purpose },
        orderBy: { created_at: 'desc' },
    });

    if (!pending) {
        return { ok: false, error: 'No pending code — request a new one', status: 404 };
    }
    if (pending.expires_at < new Date()) {
        await prisma.verificationCode.delete({ where: { id: pending.id } });
        return { ok: false, error: 'That code expired — request a new one', status: 410 };
    }
    if (pending.attempts >= MAX_ATTEMPTS) {
        await prisma.verificationCode.delete({ where: { id: pending.id } });
        return { ok: false, error: 'Too many incorrect attempts — request a new code', status: 429 };
    }

    const valid = await bcrypt.compare(code, pending.code_hash);
    if (!valid) {
        const attempts = pending.attempts + 1;
        if (attempts >= MAX_ATTEMPTS) {
            await prisma.verificationCode.delete({ where: { id: pending.id } });
            return { ok: false, error: 'Too many incorrect attempts — request a new code', status: 429 };
        }
        await prisma.verificationCode.update({ where: { id: pending.id }, data: { attempts } });
        return { ok: false, error: 'Incorrect code', status: 401 };
    }

    await prisma.verificationCode.deleteMany({ where: { user_id: userId, purpose } });
    return { ok: true, target: pending.target };
}
