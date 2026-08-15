import { prisma } from '@/lib/db';

/**
 * GET /api/me
 *
 * Returns the profile for the current mock/dev user.
 * TEMP AUTH WORKAROUND: there's no real per-request session user yet —
 * this always resolves to NEXT_PUBLIC_MOCK_USER_ID, same as the rest of
 * the dashboard.
 */
export async function GET() {
    try {
        const mockUserId = process.env.NEXT_PUBLIC_MOCK_USER_ID;

        if (!mockUserId) {
            return Response.json({ error: 'Mock user not configured' }, { status: 500 });
        }

        const user = await prisma.user.findUnique({
            where: { id: mockUserId },
            include: { tenant: { select: { name: true } }, department: { select: { name: true } } },
        });

        if (!user) {
            return Response.json({ error: 'User not found' }, { status: 404 });
        }

        return Response.json({
            data: {
                email: user.email,
                full_name: user.full_name,
                role: user.role,
                tenant_name: user.tenant.name,
                department_name: user.department?.name ?? null,
                recovery_email: user.recovery_email,
                recovery_email_verified: user.recovery_email_verified,
            },
        });
    } catch (error) {
        console.error('Me API error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}

/**
 * PUT /api/me
 *
 * Updates the current user's full name. Email is deliberately NOT handled
 * here anymore — changing it now requires proving control of the new
 * address via a one-time code (see /api/me/email/request-change and
 * /api/me/email/confirm-change), the same expectation any real account
 * settings page sets.
 */
export async function PUT(request: Request) {
    try {
        const mockUserId = process.env.NEXT_PUBLIC_MOCK_USER_ID;
        if (!mockUserId) {
            return Response.json({ error: 'Mock user not configured' }, { status: 500 });
        }

        const body = await request.json();
        const { full_name } = body;

        if (!full_name || typeof full_name !== 'string' || !full_name.trim()) {
            return Response.json({ error: 'Full name is required' }, { status: 400 });
        }

        const user = await prisma.user.update({
            where: { id: mockUserId },
            data: { full_name: full_name.trim() },
            select: { full_name: true },
        });

        return Response.json({ data: user });
    } catch (error) {
        console.error('Update profile error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
