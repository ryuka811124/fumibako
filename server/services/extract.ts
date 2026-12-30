import path from 'node:path';
import mammoth from 'mammoth';
import sanitizeHtml from 'sanitize-html';
import { config } from '../config.js';

/** Plain text for search and comparison. Images and unknown formats have none. */
export async function extractText(bytes: Buffer, mime: string): Promise<string> {
  try {
    if (mime === 'application/pdf') return await pdfText(bytes);
    if (mime.includes('wordprocessingml')) return (await mammoth.extractRawText({ buffer: bytes })).value.replace(/\n{3,}/g, '\n\n').trim();
    if (mime.startsWith('text/')) return bytes.toString('utf8').trim();
  } catch (e) {
    console.warn(`text extraction failed (${mime}):`, (e as Error).message);
  }
  return '';
}

const PDFJS = path.join(config.root, 'node_modules', 'pdfjs-dist');

async function pdfText(bytes: Buffer): Promise<string> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({
    data: new Uint8Array(bytes),
    cMapUrl: `${PDFJS}/cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${PDFJS}/standard_fonts/`,
    useSystemFonts: false
  });
  const doc = await task.promise;
  const pages: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    let line = '';
    const lines: string[] = [];
    for (const item of content.items) {
      if (!('str' in item)) continue;
      line += item.str;
      if (item.hasEOL) {
        lines.push(line);
        line = '';
      }
    }
    if (line) lines.push(line);
    pages.push(lines.join('\n'));
  }
  await task.destroy();
  return pages.join('\n\n').trim();
}

/** A Word file as safe HTML for the preview pane (headings, paragraphs, lists and tables only). */
export async function docxHtml(bytes: Buffer): Promise<string> {
  const { value } = await mammoth.convertToHtml({ buffer: bytes });
  return sanitizeHtml(value, {
    allowedTags: ['h1', 'h2', 'h3', 'h4', 'p', 'strong', 'em', 'u', 'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'br'],
    allowedAttributes: { td: ['colspan', 'rowspan'], th: ['colspan', 'rowspan'] }
  });
}
