// Renders the sample documents: PDF with pdfkit (Noto Sans CJK JP), Word with docx.
import { existsSync } from 'node:fs';
import { AlignmentType, Document, HeadingLevel, Packer, Paragraph, TextRun } from 'docx';
import PDFDocument from 'pdfkit';

export interface Doc {
  title: string;
  /** Blocks: a line starting with "## " is a heading; "＞" lines are right-aligned (dates, signatures). */
  blocks: string[];
}

const FONT_CANDIDATES = [
  process.env.FUMIBAKO_PDF_FONT,
  '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
  '/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc',
  '/usr/share/fonts/opentype/noto/NotoSansCJKjp-Regular.otf'
].filter(Boolean) as string[];
const FONT = FONT_CANDIDATES.find((f) => existsSync(f));

export function pdf(d: Doc, when = new Date()): Promise<Buffer> {
  if (!FONT) throw new Error('日本語フォント（Noto Sans CJK）が見つかりません。FUMIBAKO_PDF_FONT で指定してください');
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margins: { top: 64, bottom: 64, left: 68, right: 68 }, info: { Title: d.title, Producer: 'Fumibako seed', CreationDate: when, ModDate: when } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    if (FONT.endsWith('.ttc')) doc.registerFont('jp', FONT, 'NotoSansCJKjp-Regular');
    else doc.registerFont('jp', FONT);
    doc.font('jp');
    doc.fontSize(17).text(d.title, { align: 'center' });
    doc.moveDown(1.2);
    for (const b of d.blocks) {
      if (b.startsWith('## ')) {
        doc.moveDown(0.5).fontSize(11.5).text(b.slice(3));
        doc.moveDown(0.15);
      } else if (b.startsWith('＞')) doc.fontSize(10.5).text(b.slice(1), { align: 'right' });
      else doc.fontSize(10.5).text(b, { lineGap: 3 });
      doc.moveDown(0.25);
    }
    doc.end();
  });
}

export function docx(d: Doc, author = 'サンプル商事株式会社'): Promise<Buffer> {
  const run = (text: string, size = 21) => new TextRun({ text, size, font: { eastAsia: 'Yu Mincho', ascii: 'Century' } });
  const children = [
    new Paragraph({ alignment: AlignmentType.CENTER, heading: HeadingLevel.TITLE, spacing: { after: 360 }, children: [run(d.title, 32)] }),
    ...d.blocks.map((b) =>
      b.startsWith('## ')
        ? new Paragraph({ heading: HeadingLevel.HEADING_2, spacing: { before: 200, after: 80 }, children: [run(b.slice(3), 22)] })
        : b.startsWith('＞')
          ? new Paragraph({ alignment: AlignmentType.RIGHT, children: [run(b.slice(1))] })
          : new Paragraph({ spacing: { after: 80 }, children: [run(b)] })
    )
  ];
  return Packer.toBuffer(new Document({ creator: author, title: d.title, sections: [{ children }] }));
}

/** The plain text the app extracts: what the seed stores as the version's text. */
export const plain = (d: Doc) => [d.title, ...d.blocks.map((b) => b.replace(/^## |^＞/, ''))].join('\n');
