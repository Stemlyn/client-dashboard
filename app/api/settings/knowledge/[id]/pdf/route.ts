// app/api/settings/knowledge/[id]/pdf/route.ts
import { randomUUID } from 'crypto';
import { prisma } from '@/lib/db';
import { storage } from '@/lib/storage';
import { getSessionUser } from '@/core/auth/session';
import { requireRole, ForbiddenError } from '@/core/auth/rbac';
import { validatePdfUpload, InvalidPdfUploadError } from '@/lib/knowledge-pdf-guard';

/**
 * POST /api/settings/knowledge/:id/pdf
 *
 * Persists the original PDF file for an already-saved knowledge item.
 * Extraction (POST .../extract-pdf) and persistence are deliberately
 * separate steps (design spec §5: extraction and persistence are
 * separate steps) — this is called right after the main item Save
 * succeeds, only if a PDF is attached in the form. The upload is
 * re-validated here (never trust that a client only calls this after
 * a successful extract-pdf call).
 */
export async function POST(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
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
        const { id } = await params;

        const existing = await prisma.knowledgeItem.findUnique({ where: { id } });
        if (!existing || existing.tenant_id !== sessionUser.tenant_id) {
            return Response.json({ error: 'Knowledge item not found' }, { status: 404 });
        }

        const formData = await request.formData();
        const file = formData.get('file');
        if (!(file instanceof File)) {
            return Response.json({ error: 'file is required' }, { status: 400 });
        }

        try {
            validatePdfUpload({ size: file.size, type: file.type });
        } catch (error) {
            if (error instanceof InvalidPdfUploadError) {
                return Response.json({ error: error.message }, { status: 400 });
            }
            throw error;
        }

        const buffer = Buffer.from(await file.arrayBuffer());
        const key = `knowledge/${id}/${randomUUID()}-${file.name}`;
        await storage.put(key, buffer);

        const updated = await prisma.knowledgeItem.update({
            where: { id },
            data: { pdf_storage_key: key, pdf_filename: file.name },
        });

        return Response.json({ data: updated });
    } catch (error) {
        console.error('Persist knowledge PDF error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}

/**
 * GET /api/settings/knowledge/:id/pdf
 *
 * Streams back the retained original PDF — what the "View original
 * PDF" link points to.
 */
export async function GET(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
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
        const { id } = await params;

        const item = await prisma.knowledgeItem.findUnique({ where: { id } });
        if (!item || item.tenant_id !== sessionUser.tenant_id || !item.pdf_storage_key) {
            return Response.json({ error: 'No PDF found for this knowledge item' }, { status: 404 });
        }

        const bytes = await storage.get(item.pdf_storage_key);
        return new Response(new Uint8Array(bytes), {
            headers: {
                'Content-Type': 'application/pdf',
                'Content-Disposition': `inline; filename="${(item.pdf_filename ?? 'knowledge.pdf').replace(/"/g, '')}"`,
            },
        });
    } catch (error) {
        console.error('Get knowledge PDF error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
