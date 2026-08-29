import { prisma } from '@/lib/db';
import { getSessionUser } from '@/core/auth/session';
import { requireRole, ForbiddenError } from '@/core/auth/rbac';

/** GET /api/settings/knowledge — list this tenant's knowledge items, any status. */
export async function GET() {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser || !sessionUser.tenant_id) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        try {
            requireRole(sessionUser.role, ['SUPER_ADMIN']);
        } catch (error) {
            if (error instanceof ForbiddenError) {
                return Response.json({ error: error.message }, { status: 403 });
            }
            throw error;
        }

        const items = await prisma.knowledgeItem.findMany({
            where: { tenant_id: sessionUser.tenant_id },
            orderBy: { updated_at: 'desc' },
        });

        return Response.json({ data: items });
    } catch (error) {
        console.error('List knowledge items error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}

/** POST /api/settings/knowledge — create a new item, always starting DRAFT. */
export async function POST(request: Request) {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser || !sessionUser.tenant_id) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        try {
            requireRole(sessionUser.role, ['SUPER_ADMIN']);
        } catch (error) {
            if (error instanceof ForbiddenError) {
                return Response.json({ error: error.message }, { status: 403 });
            }
            throw error;
        }

        const body = await request.json();
        const { title, content, category, source, source_url } = body;

        if (!title || !content || !category) {
            return Response.json({ error: 'title, content, and category are required' }, { status: 400 });
        }

        const item = await prisma.knowledgeItem.create({
            data: {
                tenant_id: sessionUser.tenant_id,
                title,
                content,
                category,
                source: source || null,
                source_url: source_url || null,
                status: 'DRAFT',
            },
        });

        return Response.json({ data: item }, { status: 201 });
    } catch (error) {
        console.error('Create knowledge item error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
