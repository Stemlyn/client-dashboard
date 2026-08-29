// app/api/settings/knowledge/extract-url/route.ts
import { getSessionUser } from '@/core/auth/session';
import { requireRole, ForbiddenError } from '@/core/auth/rbac';
import { assertSafeUrl, UnsafeUrlError } from '@/lib/knowledge-url-guard';
import { extractTextFromHtml } from '@/lib/knowledge-html-extract';
import { summarizeKnowledgeWithFallback } from '@/lib/ai/manager';

const FETCH_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;

/**
 * POST /api/settings/knowledge/extract-url
 *
 * Fetches a URL server-side (behind the SSRF guard in
 * lib/knowledge-url-guard.ts), extracts its visible text, summarizes it
 * with the tenant's active AI provider (falling back to the raw text if
 * summarization fails), and returns it for the Knowledge Base form to
 * pre-fill Content with. Used by both the "Website URL" and "Google
 * Profile URL" fields — there is no separate Google-specific code path,
 * per the design spec's explicit decision.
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

        const body = await request.json();
        const { url } = body;
        if (!url || typeof url !== 'string') {
            return Response.json({ error: 'url is required' }, { status: 400 });
        }

        let safeUrl: URL;
        try {
            safeUrl = await assertSafeUrl(url);
        } catch (error) {
            if (error instanceof UnsafeUrlError) {
                return Response.json({ error: error.message }, { status: 400 });
            }
            throw error;
        }

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
        let html: string;
        try {
            const res = await fetch(safeUrl.toString(), { signal: controller.signal, redirect: 'follow' });
            if (!res.ok) {
                return Response.json({ error: `Could not fetch that URL (HTTP ${res.status})` }, { status: 400 });
            }
            const contentLength = res.headers.get('content-length');
            if (contentLength && Number(contentLength) > MAX_RESPONSE_BYTES) {
                return Response.json({ error: 'Page is too large to fetch' }, { status: 400 });
            }
            const buffer = await res.arrayBuffer();
            if (buffer.byteLength > MAX_RESPONSE_BYTES) {
                return Response.json({ error: 'Page is too large to fetch' }, { status: 400 });
            }
            html = Buffer.from(buffer).toString('utf-8');
        } catch {
            return Response.json({ error: 'Could not reach that URL' }, { status: 400 });
        } finally {
            clearTimeout(timer);
        }

        const { text: rawText, title } = extractTextFromHtml(html);
        if (!rawText) {
            return Response.json({ error: 'No readable text found on that page' }, { status: 400 });
        }

        const summarized = await summarizeKnowledgeWithFallback(sessionUser.tenant_id, { rawText });
        const usedSummary = Boolean(summarized?.summary && summarized.summary.trim().length > 0);
        const text = usedSummary ? (summarized as { summary: string }).summary : rawText;

        return Response.json({ data: { text, title, summarized: usedSummary } });
    } catch (error) {
        console.error('Extract URL error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
