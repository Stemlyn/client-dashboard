import { prisma } from '@/lib/db';
import { getSessionUser } from '@/core/auth/session';

export async function GET() {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser || !sessionUser.tenant_id) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }

        const data = await prisma.emailEvent.findMany({
            where: { tenant_id: sessionUser.tenant_id },
            orderBy: { created_at: 'desc' },
        });

        return Response.json({ data }, { status: 200 });
    } catch (error) {
        console.error('Emails API error:', error);
        return Response.json({ error: "Internal Server Error" }, { status: 500 });
    }
}
