import { prisma } from '@/lib/db';
import { getSessionUser } from '@/core/auth/session';

/**
 * PATCH /api/settings/signatures/:id
 *
 * Renames/edits a signature, or sets it as the default — setting a new
 * default atomically clears the flag on every other signature this user
 * owns, so there's always at most one.
 */
export async function PATCH(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { id } = await params;
        const sessionUser = await getSessionUser();
        if (!sessionUser) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const userId = sessionUser.id;

        const existing = await prisma.signature.findUnique({ where: { id } });
        if (!existing || existing.user_id !== userId) {
            return Response.json({ error: 'Signature not found' }, { status: 404 });
        }

        const body = await request.json();
        const { name, html, is_default } = body;

        if (is_default === true) {
            await prisma.$transaction([
                prisma.signature.updateMany({ where: { user_id: userId }, data: { is_default: false } }),
                prisma.signature.update({ where: { id }, data: { is_default: true } }),
            ]);
        }

        const signature = await prisma.signature.update({
            where: { id },
            data: {
                ...(name !== undefined ? { name: String(name).trim() } : {}),
                ...(html !== undefined ? { html: String(html) } : {}),
            },
        });

        return Response.json({ data: signature });
    } catch (error) {
        console.error('Update signature error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}

/**
 * DELETE /api/settings/signatures/:id
 *
 * If the deleted signature was the default, promotes whichever remains
 * (oldest first) to default so there's never an orphaned "auto-insert"
 * setting pointing at nothing.
 */
export async function DELETE(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { id } = await params;
        const sessionUser = await getSessionUser();
        if (!sessionUser) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const userId = sessionUser.id;

        const existing = await prisma.signature.findUnique({ where: { id } });
        if (!existing || existing.user_id !== userId) {
            return Response.json({ error: 'Signature not found' }, { status: 404 });
        }

        await prisma.signature.delete({ where: { id } });

        if (existing.is_default) {
            const next = await prisma.signature.findFirst({
                where: { user_id: userId },
                orderBy: { created_at: 'asc' },
            });
            if (next) {
                await prisma.signature.update({ where: { id: next.id }, data: { is_default: true } });
            }
        }

        return Response.json({ message: 'Signature deleted' });
    } catch (error) {
        console.error('Delete signature error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
