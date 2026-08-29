// lib/knowledge-pdf-guard.ts

/** Design spec §5: reject anything over 15MB. */
export const MAX_PDF_BYTES = 15 * 1024 * 1024;

export class InvalidPdfUploadError extends Error {}

export interface PdfUploadMeta {
    size: number;
    type: string;
}

/**
 * Pure validation, no I/O — shared by extract-pdf (validate before
 * spending time parsing) and :id/pdf (re-validate before persisting,
 * since that route can't trust a client claiming "I already passed
 * extract-pdf's check").
 */
export function validatePdfUpload(meta: PdfUploadMeta): void {
    if (meta.type !== 'application/pdf') {
        throw new InvalidPdfUploadError('Only PDF files are accepted');
    }
    if (meta.size === 0) {
        throw new InvalidPdfUploadError('The uploaded file is empty');
    }
    if (meta.size > MAX_PDF_BYTES) {
        throw new InvalidPdfUploadError('PDF is too large (max 15MB)');
    }
}
