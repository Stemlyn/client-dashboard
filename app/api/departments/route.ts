import { prisma } from '@/lib/db';

export async function GET() {
    try {
        const data = await prisma.department.findMany({
            where: { tenant_id: process.env.NEXT_PUBLIC_MOCK_TENANT_ID },
            orderBy: { name: 'asc' },
        });

        return Response.json({ data }, { status: 200 });
    } catch (error) {
        console.error('Departments API error:', error);
        return Response.json({ error: "Internal Server Error" }, { status: 500 });
    }
}
