import { prisma } from '@/lib/db';
import { getSessionUser } from '@/core/auth/session';

export async function GET() {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser || !sessionUser.tenant_id) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }

        const events = await prisma.emailEvent.findMany({
            where: { tenant_id: sessionUser.tenant_id },
            orderBy: { created_at: 'desc' },
            include: {
                department: { select: { name: true } },
                assigned_user: { select: { full_name: true } },
            },
        });

        // Preserve the shape the frontend expects: `departments(name)` and
        // `users:assigned_user_id(full_name)` embeds from the old Supabase query.
        const data = events.map(({ department, assigned_user, ...event }) => ({
            ...event,
            departments: department,
            users: assigned_user,
        }));

        return Response.json({ data }, { status: 200 });
    } catch (error) {
        console.error('Escalations API error:', error);
        return Response.json({ error: "Internal Server Error" }, { status: 500 });
    }
}
