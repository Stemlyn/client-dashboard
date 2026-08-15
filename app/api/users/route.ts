import { prisma } from '@/lib/db';

export async function GET() {
    try {
        const users = await prisma.user.findMany({
            where: { tenant_id: process.env.NEXT_PUBLIC_MOCK_TENANT_ID },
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
