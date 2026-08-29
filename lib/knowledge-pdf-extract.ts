// lib/knowledge-pdf-extract.ts
import { PDFParse } from 'pdf-parse';

/**
 * Thin wrapper around pdf-parse's PDFParse class. Note: pdf-parse@2.x's
 * real API is `new PDFParse({ data: buffer }).getText()` — NOT the
 * `pdfParse(buffer)` function-call API that some older docs/tutorials
 * show for pdf-parse@1.x. Verified directly against a real PDF before
 * writing this.
 */
export async function extractTextFromPdf(buffer: Buffer): Promise<string> {
    const parser = new PDFParse({ data: buffer });
    try {
        const result = await parser.getText();
        return result.text;
    } finally {
        await parser.destroy();
    }
}
