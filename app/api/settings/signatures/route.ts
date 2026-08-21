import { prisma } from '@/lib/db';
import { getSessionUser } from '@/core/auth/session';

/**
 * GET/POST /api/settings/signatures
 *
 * A per-agent signature library (replacing the old single signature_html
 * field on User) — an agent can hold several named signatures and choose
 * one per message, or none. `autoNew`/`autoReply` describe whether the
 * default signature is pre-selected when composing/replying; a message can
 * always override that in the composer itself.
 *
 * Lazily migrates the old single signature_html into a "Default" row the
 * first time this is called for a user who has one but no Signature rows
 * yet, so nothing already saved is lost.
 */
export async function GET() {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const userId = sessionUser.id;

        const user = await prisma.user.findUnique({
            where: { id: userId },
            select: { signature_html: true, signature_auto_new: true, signature_auto_reply: true },
        });
        if (!user) {
            return Response.json({ error: 'User not found' }, { status: 404 });
        }

        let signatures = await prisma.signature.findMany({
            where: { user_id: userId },
            orderBy: { created_at: 'asc' },
        });

        if (signatures.length === 0 && user.signature_html) {
            const migrated = await prisma.signature.create({
                data: { user_id: userId, name: 'Default', html: user.signature_html, is_default: true },
            });
            signatures = [migrated];
        }

        return Response.json({
            data: {
                signatures,
                autoNew: user.signature_auto_new,
                autoReply: user.signature_auto_reply,
            },
        });
    } catch (error) {
        console.error('List signatures error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}

export async function POST(request: Request) {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const userId = sessionUser.id;

        const body = await request.json();
        const { name, html } = body;
        if (!name || typeof name !== 'string' || !name.trim()) {
            return Response.json({ error: 'name is required' }, { status: 400 });
        }

        const existingCount = await prisma.signature.count({ where: { user_id: userId } });

        const signature = await prisma.signature.create({
            data: {
                user_id: userId,
                name: name.trim(),
                html: html || '',
                is_default: existingCount === 0, // first one becomes the default automatically
            },
        });

        return Response.json({ data: signature }, { status: 201 });
    } catch (error) {
        console.error('Create signature error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}

/**
 * PATCH /api/settings/signatures — updates the two auto-insert flags only
 * (per-signature edits live at /api/settings/signatures/:id).
 */
export async function PATCH(request: Request) {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const userId = sessionUser.id;

        const body = await request.json();
        const { autoNew, autoReply } = body;

        const user = await prisma.user.update({
            where: { id: userId },
            data: {
                ...(autoNew !== undefined ? { signature_auto_new: Boolean(autoNew) } : {}),
                ...(autoReply !== undefined ? { signature_auto_reply: Boolean(autoReply) } : {}),
            },
            select: { signature_auto_new: true, signature_auto_reply: true },
        });

        return Response.json({ data: { autoNew: user.signature_auto_new, autoReply: user.signature_auto_reply } });
    } catch (error) {
        console.error('Update signature flags error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
