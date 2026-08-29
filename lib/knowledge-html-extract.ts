// lib/knowledge-html-extract.ts
import * as cheerio from 'cheerio';

export interface ExtractedPage {
    text: string;
    title: string;
}

/**
 * Strips a raw HTML page down to its visible text — drops <script>,
 * <style>, <nav>, <footer>, <header> entirely (navigation/boilerplate,
 * never real content), then joins whatever text remains into a single
 * whitespace-normalized block. No formatting/markup is preserved, same
 * as how KnowledgeItem.content already works everywhere else in this
 * app.
 */
export function extractTextFromHtml(html: string): ExtractedPage {
    const $ = cheerio.load(html);
    $('script, style, nav, footer, header').remove();
    const text = $('body').text().replace(/\s+/g, ' ').trim();
    const title = $('title').first().text().trim();
    return { text, title };
}
