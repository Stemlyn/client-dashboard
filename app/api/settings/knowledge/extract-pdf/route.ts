// app/api/settings/knowledge/extract-pdf/route.ts
import { getSessionUser } from '@/core/auth/session';
import { requireRole, ForbiddenError } from '@/core/auth/rbac';
import { validatePdfUpload, InvalidPdfUploadError } from '@/lib/knowledge-pdf-guard';
import { extractTextFromPdf } from '@/lib/knowledge-pdf-extract';
import { summarizeKnowledgeWithFallback } from '@/lib/ai/manager';

/**
 * POST /api/settings/knowledge/extract-pdf
 *
 * Accepts a multipart PDF upload, extracts its text, summarizes it
 * (falling back to the raw text if summarization fails), and returns
 * it for the Knowledge Base form to pre-fill Content with. This call
 * only extracts — it does not persist the file; see
 * app/api/settings/knowledge/[id]/pdf/route.ts for that.
 */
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
        let rawText: string;
        try {
            rawText = await extractTextFromPdf(buffer);
        } catch {
            return Response.json({ error: 'Could not read text from that PDF (it may be a scanned image with no text layer)' }, { status: 400 });
        }

        if (!rawText.trim()) {
            return Response.json({ error: 'Could not read text from that PDF (it may be a scanned image with no text layer)' }, { status: 400 });
        }

        const summarizationResult = await summarizeKnowledgeWithFallback(sessionUser.tenant_id, { rawText });
        const usedSummary = Boolean(summarizationResult?.summary && summarizationResult.summary.trim().length > 0);
        const text = usedSummary ? (summarizationResult as { summary: string }).summary : rawText;

        return Response.json({ data: { text, filename: file.name, summarized: usedSummary } });
    } catch (error) {
        console.error('Extract PDF error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
