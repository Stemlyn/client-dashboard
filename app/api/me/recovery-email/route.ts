import { prisma } from '@/lib/db';

/** DELETE /api/me/recovery-email — unlinks the current recovery email. */
export async function DELETE() {
    try {
        const mockUserId = process.env.NEXT_PUBLIC_MOCK_USER_ID;
        if (!mockUserId) {
            return Response.json({ error: 'Mock user not configured' }, { status: 500 });
        }

        await prisma.user.update({
            where: { id: mockUserId },
            data: { recovery_email: null, recovery_email_verified: false },
        });

        return Response.json({ success: true });
    } catch (error) {
        console.error('Remove recovery email error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
