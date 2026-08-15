import { prisma } from '@/lib/db';
import { consumeVerificationCode } from '@/lib/verification-code';

/**
 * POST /api/me/email/confirm-change
 *
 * Step 2: verifies the code sent to the new address, then commits the
 * email change — updating both User.email and the matching TempAuthUser
 * row (the login lookup key) atomically so the login credential stays
 * attached to the account.
 */
export async function POST(request: Request) {
    try {
        const mockUserId = process.env.NEXT_PUBLIC_MOCK_USER_ID;
        if (!mockUserId) {
            return Response.json({ error: 'Mock user not configured' }, { status: 500 });
        }

        const body = await request.json();
        const code = typeof body.code === 'string' ? body.code.trim() : '';
        if (!code) {
            return Response.json({ error: 'Enter the verification code' }, { status: 400 });
        }

        const result = await consumeVerificationCode(mockUserId, 'email_change', code);
        if (!result.ok || !result.target) {
            return Response.json({ error: result.error || 'Verification failed' }, { status: result.status ?? 400 });
        }
        const newEmail = result.target;

        const current = await prisma.user.findUnique({ where: { id: mockUserId }, select: { email: true } });
        if (!current) {
            return Response.json({ error: 'User not found' }, { status: 404 });
        }

        const user = await prisma.$transaction(async (tx) => {
            const updated = await tx.user.update({
                where: { id: mockUserId },
                data: { email: newEmail },
                select: { email: true, full_name: true },
            });

            const existingAuth = await tx.tempAuthUser.findUnique({ where: { email: current.email } });
            if (existingAuth) {
                await tx.tempAuthUser.update({
                    where: { email: current.email },
                    data: { email: newEmail },
                });
            }

            return updated;
        });

        return Response.json({ data: user });
    } catch (error) {
        console.error('Confirm email change error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
