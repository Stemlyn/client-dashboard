# Knowledge Base Ingestion (PDF / Website / Google Profile / Text) — Design

## 1. Problem

The Knowledge Base (Settings → Knowledge Base) is the only source of truth the AI is allowed to answer customer messages from — `lib/ai/capabilities/reply-generation.ts`'s system prompt already enforces this strictly: *"You may ONLY answer using the approved knowledge provided to you — never invent information... If the approved knowledge does not actually answer the question, set replyText to an empty string... do not guess."* That constraint is not new work; it already exists and needs no changes.

What's missing is a fast way to *fill* that knowledge base. Today, every item is populated by manually typing Title/Category/Content into a plain form (`app/(dashboard)/settings/knowledge/page.tsx`). For a real business, most of what the AI should know already exists elsewhere — a company PDF (FAQ doc, price list, policy sheet), a website, a Google Business Profile listing. This spec adds three ways to pull that existing content in, plus an AI summarization pass that condenses whatever's pulled in down to the facts that actually matter — so admins spend their time reviewing a short summary instead of retyping or wading through a raw page/document dump.

## 2. Scope

**In scope:** extending the existing "Add Knowledge Item" form with PDF upload, Website URL, and Google Profile URL as ways to *fill* the item's Content field, plus keeping the existing direct-text-entry option. All items still go through the existing DRAFT → APPROVED review gate unchanged.

**Explicitly out of scope:**
- Any change to `knowledge-retriever.ts` or the reply-generation prompt/grounding behavior — already correct, untouched.
- Google Places API integration (structured business data via API key/billing) — Google Profile links are extracted with the same generic web-page extractor as Website links, per an explicit decision below.
- Chunking/splitting long extracted text into multiple knowledge items — a big page or PDF becomes one Content field, same as if a human pasted it in.
- Re-extract / refresh-from-source — editing Content by hand covers this; no "refresh" button.
- OCR for scanned/image-only PDFs — if a PDF has no text layer, extraction fails cleanly and the admin types the content by hand.

## 3. Data model

Two new nullable columns on `KnowledgeItem` (`prisma/schema.prisma`):

```prisma
model KnowledgeItem {
  // ...existing fields unchanged...
  source_url       String?   // the website/Google Profile URL that was fetched, kept for reference
  pdf_storage_key  String?   // set if a PDF was uploaded and retained
  pdf_filename     String?   // original filename, for the "View original PDF" link
}
```

No new `source_type` enum — which kind of source an item came from is inferable: PDF if `pdf_storage_key` is set, URL if `source_url` is set, otherwise plain text. The existing `source` field (a free-text human label, e.g. "Company FAQ") is unchanged and independent of these.

PDFs are stored via the existing `Storage` abstraction (`lib/storage.ts`, same interface `EmailAttachment` already uses for email attachments) — `storage.put(key, buffer)` — so swapping the local-disk backend for something else later touches one file, not this feature.

## 4. Form design

One form (per explicit decision — no source-type tabs). Title/Category/Source stay as they are today. Below them, three **fill helpers** and the existing Content textarea:

```
Title:     [___________________]
Category:  [___________________]
Source:    [___________________]   (optional label, unchanged from today)

Fill content from:
  📄 Upload PDF          [Choose file]            → reads & summarizes into Content below
  🔗 Website URL          [https://...] [Fetch]   → reads & summarizes into Content below
  📍 Google Profile URL   [https://...] [Fetch]   → same pipeline as Website

Content:   [textarea — always the final, editable, required field, as today]
```

**Why helpers, not four competing submit paths:** Content is always the one field that actually gets saved (matches the unchanged `KnowledgeItem.content` column and the unchanged save API). PDF/Website/Google Profile are optional ways to *populate* it before saving; typing directly into Content is what today's "Text" entry already is — no separate UI needed for that.

**Extract and summarize happen as one combined step**, not two: picking a PDF or clicking Fetch shows a single "Reading & summarizing…" spinner, and Content fills with the AI's condensed summary directly — not the raw extracted text. There is no separate "raw text" preview and no separate "Summarize" button (see §5 for what happens if summarization itself fails).

**Overwrite protection:** a successful fill replaces the Content field. If Content is already non-empty at that point, a confirmation prompt appears first ("Replace current content with the new summary?") — nothing is silently clobbered.

**Timing:** the fill (extract+summarize) is a separate step that happens *before* Save (not bundled into the final save call), so a slow or failing fill never risks losing Title/Category the admin already typed, and the admin can always review/edit the summary before it's ever persisted.

A successful URL fetch also pre-fills Title from the page's `<title>` tag if Title is still empty (never overwrites an already-typed Title). A successful PDF upload does the same using the filename (minus extension) if Title is empty.

**"Remove source" action** (on the item list, not the add form): once an item has been saved, if it has a `source_url` or a retained PDF (`pdf_storage_key`), a small "Remove source" control appears next to it — separate from the existing full-item Delete. Removing the source clears `source_url`, or deletes the stored PDF file and clears `pdf_storage_key`/`pdf_filename` — the item's Content (the summary) and its DRAFT/APPROVED/ARCHIVED status are untouched. This is the "once you've learned it, you don't need to keep carrying the source around" action: the summary already captured what mattered. A confirmation dialog (reusing the existing `ConfirmationDialog` component, same as item Delete) makes this explicit: "Remove source? The saved knowledge text stays — only the link/file is deleted."

## 5. Extraction + summarization pipeline

Four new API routes, all gated the same way the existing Knowledge routes are (`getSessionUser()` + `requireRole(..., ['SUPER_ADMIN'])`):

### New AI capability: `knowledge_summarization`

Follows this codebase's existing capability pattern exactly (`lib/ai/capabilities/*.ts` + `lib/ai/manager.ts`):

- `'knowledge_summarization'` is added to the `AICapability` union in `lib/ai/interfaces.ts`.
- `lib/ai/capabilities/knowledge-summarization.ts` exports `summarizeKnowledge(provider, input: { rawText: string }): Promise<{ summary: string }>`, with a system prompt instructing the model to condense the input down to the concrete facts a customer-support AI would need to answer questions from (pricing, policies, hours, contact details, FAQs, procedures) — stripping navigation/marketing/boilerplate text — and to return plain text, not commentary about the source.
- `lib/ai/manager.ts` gets `summarizeKnowledgeWithProvider(provider, input)` and `summarizeKnowledgeWithFallback(tenantId, input)`, matching the exact shape of the existing `generateReplyWithProvider`/`generateReplyWithFallback` pair — same timeout wrapper, same "log and return null on failure" behavior, no new error-handling pattern invented.
- **Fallback behavior:** if `summarizeKnowledgeWithFallback` returns `null` (provider down, timeout, no active provider configured for the tenant, malformed output), the extraction routes below fall back to returning the *raw* extracted text instead, with `summarized: false` in the response so the UI can show a small note ("Summarization unavailable — showing the raw extracted text; feel free to trim it."). This is never a dead end — Content still gets filled with something.

### `POST /api/settings/knowledge/extract-pdf`
- Accepts a multipart file upload.
- Guardrails: reject anything over 15MB; reject anything whose content-type/extension isn't `application/pdf`.
- Parses with `pdf-parse` (plain Node PDF-to-text library, no external service/network call) to get raw text, then discards the buffer.
- Runs `summarizeKnowledgeWithFallback` on the raw text.
- Returns `{ text, filename, summarized }` — `text` is the summary (or the raw text if summarization failed), `summarized` reports which.
- If the PDF has no extractable text layer at all (e.g. a scanned image), returns a clear error rather than an empty success — nothing to summarize in that case either.

The browser keeps holding the originally-picked `File` object in memory (form state), the same way any file input would. Persisting the *file itself* is a separate step, not bundled into the JSON-only item Save:

### `POST /api/settings/knowledge/:id/pdf`
- Called right after the main item Save succeeds (item already exists with an id), only if a PDF file is currently attached in the form.
- Accepts the same multipart file, re-validated with the same size/MIME guardrails as `extract-pdf` (the client can't be trusted to only call this after a successful extraction).
- Persists it via `storage.put()` and sets `pdf_storage_key`/`pdf_filename` on that `KnowledgeItem`.
- If this step fails (storage error, etc.), the item itself is already saved with its Content intact — the failure only means no "View original PDF" link appears; it's surfaced as a non-blocking toast, not a lost save.

### `POST /api/settings/knowledge/extract-url`
- Accepts `{ url }`.
- **SSRF guardrails** (mandatory, not optional — this endpoint fetches an arbitrary client-supplied URL from the server):
  - Only `http`/`https` schemes accepted.
  - Resolve the hostname; reject private/reserved/loopback/link-local IP ranges (`127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16` — this specifically blocks cloud metadata endpoints like `169.254.169.254`).
  - 10-second request timeout.
  - 5MB response-size cap.
- Fetches the page, parses the HTML with `cheerio`, strips `<script>`, `<style>`, `<nav>`, `<footer>`, `<header>` elements, and joins the remaining visible text into a single plain-text block.
- Runs `summarizeKnowledgeWithFallback` on that raw text, same as the PDF path.
- Returns `{ text, title, summarized }` — `text` is the summary (or raw extracted text on summarization failure), `title` from the page's `<title>` tag (may be empty).
- Google Profile URLs use this exact same endpoint/pipeline — no separate Google-specific code path. Per explicit decision, Google Business Profile pages are typically JavaScript-rendered and may extract poorly or return near-empty raw text (which then summarizes to little or nothing); when that happens it's treated like any other website that scrapes badly — the admin edits the (possibly thin) result by hand, same recovery path as any other extraction shortfall.

Neither extractor is a hard dependency for saving an item — Content can always be typed/edited directly regardless of whether extraction or summarization succeeded.

### `DELETE /api/settings/knowledge/:id/source`
- Clears the item's source reference without touching its Content or status:
  - If `pdf_storage_key` is set: deletes the file via `storage.delete()`, clears `pdf_storage_key` and `pdf_filename`.
  - Else if `source_url` is set: clears `source_url`.
  - If neither is set (a plain-text item), returns a 400 — there's nothing to remove.
- Does not change `status`, `content`, `title`, or `category` — an APPROVED item stays APPROVED.

## 6. Error handling

- Extraction failure (bad/unreachable URL, blocked scraping, no-text-layer PDF, oversized file, disallowed host) shows a specific inline error message and never blocks the rest of the form — Title/Category/Source stay intact, Content stays whatever it already was, and the admin can type Content by hand and save normally.
- Summarization failure (AI provider down/timeout/no active provider) never fails the request — it falls back to the raw extracted text (see §5) with a `summarized: false` flag surfaced as an inline note, not an error.
- The `:id/pdf` persistence step failing after a successful item Save is non-blocking (see §5) — surfaced as a toast, the saved item is not rolled back.
- Removing a source (`DELETE .../source`) that has nothing to remove returns a 400 rather than silently succeeding — the UI only shows the "Remove source" control when there's actually a `source_url` or `pdf_storage_key` to remove, so this is a defensive check, not an expected user path.
- Save behaves exactly as it does today: `title`, `content`, and `category` are required; the item is always created as `DRAFT`.

## 7. Testing

- `pdf-parse` wrapping logic and the HTML-to-text cleanup (`cheerio` step) are pure enough to unit test with `node --test`: feed a fixture PDF buffer / a known HTML string, assert on the extracted text.
- The SSRF hostname guard is a pure function (`url → boolean`/throws) and gets direct unit tests: a private-IP host, a `169.254.169.254` host, a `localhost` host, and a normal public host, asserting the guard rejects the first three and allows the last.
- `summarizeKnowledge(provider, input)` gets unit tests the same way `generateReply`/`classify` already do (see `reply-generation.test.ts`/`classification.test.ts` for the pattern) — a mock `AIProvider` returning canned text, asserting the function returns it as `summary` and that malformed provider output is rejected rather than silently passed through.
- The route handlers themselves (`extract-pdf`, `extract-url`, `:id/pdf`, `:id/source`) are not unit-tested, matching this codebase's existing precedent for the other Knowledge Base routes (verified manually instead).
- No changes to `lib/ai/knowledge-retriever.ts` or `lib/ai/capabilities/reply-generation.ts` — their existing test suites are untouched and continue to pass as-is.

## 8. Non-goals (restated)

- No changes to AI grounding/retrieval behavior — already correct.
- No Google Places API integration.
- No chunking of long extracted text into multiple items.
- No re-extract/refresh-from-source action, and no manual "Summarize" trigger separate from extraction — the two always happen together, in one step.
- No OCR for scanned PDFs.
- No retained snapshot file for Website/Google Profile sources (only PDFs get a retained file) — per explicit decision.
- No changes to the existing DRAFT/APPROVED/ARCHIVED workflow, roles, or the Knowledge Base list view beyond: an optional "View original PDF" link when `pdf_storage_key` is set, and a "Remove source" control when `source_url` or `pdf_storage_key` is set.
