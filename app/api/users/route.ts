import { prisma } from '@/lib/db';
import { getSessionUser } from '@/core/auth/session';

export async function GET() {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser || !sessionUser.tenant_id) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }

        const users = await prisma.user.findMany({
            where: { tenant_id: sessionUser.tenant_id },
            orderBy: { created_at: 'desc' },
            include: { department: { select: { name: true } } },
        });

        // Transform to include department_name, matching the old Supabase shape
        const data = users.map(({ department, ...user }) => ({
            ...user,
            department_name: department?.name || 'No Department',
        }));

        return Response.json({ data });
    } catch (error) {
        console.error('Unexpected error:', error);
        return Response.json({ error: 'Internal server error' }, { status: 500 });
    }
}
