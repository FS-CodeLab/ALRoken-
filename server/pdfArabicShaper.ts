import fs from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit';

export const FONT_AR_REGULAR = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';
export const FONT_AR_BOLD = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf';
export const FONT_EN_REGULAR = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';
export const FONT_EN_BOLD = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf';
export const FONT_MONO = '/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf';

// Contextual Arabic Presentation Forms-B table: [isolated, final, initial, medial]
const ARABIC_FORMS: Record<number, [number, number, number | null, number | null]> = {
  0x0621: [0xfe80, 0xfe80, null, null], // ء
  0x0622: [0xfe81, 0xfe82, null, null], // آ
  0x0623: [0xfe83, 0xfe84, null, null], // أ
  0x0624: [0xfe85, 0xfe86, null, null], // ؤ
  0x0625: [0xfe87, 0xfe88, null, null], // إ
  0x0626: [0xfe89, 0xfe8a, 0xfe8b, 0xfe8c], // ئ
  0x0627: [0xfe8d, 0xfe8e, null, null], // ا
  0x0628: [0xfe8f, 0xfe90, 0xfe91, 0xfe92], // ب
  0x0629: [0xfe93, 0xfe94, null, null], // ة
  0x062a: [0xfe95, 0xfe96, 0xfe97, 0xfe98], // ت
  0x062b: [0xfe99, 0xfe9a, 0xfe9b, 0xfe9c], // ث
  0x062c: [0xfe9d, 0xfe9e, 0xfe9f, 0xfea0], // ج
  0x062d: [0xfea1, 0xfea2, 0xfea3, 0xfea4], // ح
  0x062e: [0xfea5, 0xfea6, 0xfea7, 0xfea8], // خ
  0x062f: [0xfea9, 0xfeaa, null, null], // د
  0x0630: [0xfeab, 0xfeac, null, null], // ذ
  0x0631: [0xfead, 0xfeae, null, null], // ر
  0x0632: [0xfeaf, 0xfeb0, null, null], // ز
  0x0633: [0xfeb1, 0xfeb2, 0xfeb3, 0xfeb4], // س
  0x0634: [0xfeb5, 0xfeb6, 0xfeb7, 0xfeb8], // ش
  0x0635: [0xfeb9, 0xfeba, 0xfebb, 0xfebc], // ص
  0x0636: [0xfebd, 0xfebe, 0xfebf, 0xfec0], // ض
  0x0637: [0xfec1, 0xfec2, 0xfec3, 0xfec4], // ط
  0x0638: [0xfec5, 0xfec6, 0xfec7, 0xfec8], // ظ
  0x0639: [0xfec9, 0xfeca, 0xfecb, 0xfecc], // ع
  0x063a: [0xfecd, 0xfece, 0xfecf, 0xfed0], // غ
  0x0640: [0x0640, 0x0640, 0x0640, 0x0640], // ـ Tatweel
  0x0641: [0xfed1, 0xfed2, 0xfed3, 0xfed4], // ف
  0x0642: [0xfed5, 0xfed6, 0xfed7, 0xfed8], // ق
  0x0643: [0xfed9, 0xfeda, 0xfedb, 0xfedc], // ك
  0x0644: [0xfedd, 0xfede, 0xfedf, 0xfee0], // ل
  0x0645: [0xfee1, 0xfee2, 0xfee3, 0xfee4], // م
  0x0646: [0xfee5, 0xfee6, 0xfee7, 0xfee8], // ن
  0x0647: [0xfee9, 0xfeea, 0xfeeb, 0xfeec], // ه
  0x0648: [0xfeed, 0xfeee, null, null], // و
  0x0649: [0xfeef, 0xfef0, null, null], // ى
  0x064a: [0xfef1, 0xfef2, 0xfef3, 0xfef4], // ي
  0x067e: [0xfb56, 0xfb57, 0xfb58, 0xfb59], // پ
  0x0686: [0xfb7a, 0xfb7b, 0xfb7c, 0xfb7d], // چ
  0x06a4: [0xfb6a, 0xfb6b, 0xfb6c, 0xfb6d], // ڤ
  0x06af: [0xfb92, 0xfb93, 0xfb94, 0xfb95], // گ
  0x06cc: [0xfbfc, 0xfbfd, 0xfbfe, 0xfbff], // ی
};

const LAM_ALEF_LIGATURES: Record<number, [number, number]> = {
  0x0622: [0xfef5, 0xfef6], // لآ
  0x0623: [0xfef7, 0xfef8], // لأ
  0x0625: [0xfef9, 0xfefa], // لإ
  0x0627: [0xfefb, 0xfefc], // لا
};

function isTashkeel(cp: number): boolean {
  return (cp >= 0x064b && cp <= 0x065f) || cp === 0x0670;
}

function isArabicCodePoint(cp: number): boolean {
  return (
    (cp >= 0x0600 && cp <= 0x06ff) ||
    (cp >= 0x0750 && cp <= 0x077f) ||
    (cp >= 0xfe70 && cp <= 0xfefc) ||
    (cp >= 0xfb50 && cp <= 0xfdff)
  );
}

export function hasArabic(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    if (isArabicCodePoint(text.charCodeAt(i))) return true;
  }
  return false;
}

function canJoinRight(cp: number): boolean {
  return Boolean(ARABIC_FORMS[cp]);
}

function canJoinLeft(cp: number): boolean {
  const form = ARABIC_FORMS[cp];
  return Boolean(form && form[2] !== null);
}

/**
 * Shapes an Arabic word/run into Unicode Presentation Forms-B (connected glyphs)
 * without reversing order yet.
 */
function shapeArabicLogical(input: string): string {
  const chars: number[] = [];
  for (let i = 0; i < input.length; i++) {
    const cp = input.charCodeAt(i);
    if (!isTashkeel(cp)) {
      chars.push(cp);
    }
  }

  const out: number[] = [];
  for (let i = 0; i < chars.length; i++) {
    const cur = chars[i];
    const prev = i > 0 ? chars[i - 1] : 0;
    const next = i + 1 < chars.length ? chars[i + 1] : 0;

    // Lam + Alef ligature check
    if (cur === 0x0644 && LAM_ALEF_LIGATURES[next]) {
      const joinsPrev = prev !== 0 && canJoinLeft(prev);
      const lig = LAM_ALEF_LIGATURES[next];
      out.push(joinsPrev ? lig[1] : lig[0]);
      i += 1;
      continue;
    }

    const forms = ARABIC_FORMS[cur];
    if (!forms) {
      out.push(cur);
      continue;
    }

    const joinsPrev = prev !== 0 && canJoinLeft(prev) && canJoinRight(cur);
    const joinsNext = next !== 0 && canJoinLeft(cur) && canJoinRight(next);

    if (joinsPrev && joinsNext && forms[3] !== null) {
      out.push(forms[3]);
    } else if (joinsPrev) {
      out.push(forms[1]);
    } else if (joinsNext && forms[2] !== null) {
      out.push(forms[2]);
    } else {
      out.push(forms[0]);
    }
  }

  return String.fromCharCode(...out);
}

/**
 * Shapes Arabic characters (contextual Presentation Forms-B + Lam-Alef ligatures)
 * in logical order; PDFKit/fontkit handles RTL BiDi display order natively for
 * strong RTL presentation-form codepoints while preserving embedded LTR spans.
 */
export function toVisualPdfLine(logicalLine: string): string {
  if (!hasArabic(logicalLine)) return logicalLine;
  return shapeArabicLogical(logicalLine);
}

export interface PdfSectionBlock {
  headingAr: string;
  headingEn: string;
  paragraphsAr?: string[];
  paragraphsEn?: string[];
  bulletsAr?: string[];
  bulletsEn?: string[];
  table?: {
    headers: string[];
    rows: string[][];
    rtl?: boolean;
  };
  codeBlock?: {
    title?: string;
    content: string;
  };
}

export interface InstitutionalPdfSpec {
  outputPath: string;
  docCode: string;
  classification: 'PUBLIC' | 'PARTNER CONFIDENTIAL';
  titleAr: string;
  titleEn: string;
  subtitleAr: string;
  subtitleEn: string;
  version: string;
  effectiveDate: string;
  readinessNotice?: string;
  sections: PdfSectionBlock[];
}

function wrapTextLogical(
  doc: PDFKit.PDFDocument,
  text: string,
  maxWidth: number,
  fontPath: string,
  fontSize: number,
  isRtl: boolean
): string[] {
  doc.font(fontPath).fontSize(fontSize);
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [''];

  const lines: string[] = [];
  let current = '';
  for (const w of words) {
    const candidate = current ? `${current} ${w}` : w;
    const measureStr = isRtl ? toVisualPdfLine(candidate) : candidate;
    if (doc.widthOfString(measureStr) <= maxWidth || !current) {
      current = candidate;
    } else {
      lines.push(current);
      current = w;
    }
  }
  if (current) lines.push(current);
  return lines;
}

export async function generateInstitutionalBilingualPdf(spec: InstitutionalPdfSpec): Promise<string> {
  await fs.promises.mkdir(path.dirname(spec.outputPath), { recursive: true });

  const doc = new PDFDocument({
    size: 'A4',
    margins: { top: 62, bottom: 56, left: 48, right: 48 },
    bufferPages: true,
    info: {
      Title: `${spec.titleEn} | ${spec.titleAr}`,
      Author: 'RUKN WALLET Enterprise Architecture',
      Subject: `${spec.docCode} (${spec.classification})`,
      Creator: 'RUKN WALLET Documentation Engine v2027',
    },
  });

  const chunks: Buffer[] = [];
  doc.on('data', (chunk: Buffer) => chunks.push(chunk));

  const pageWidth = doc.page.width;
  const pageHeight = doc.page.height;
  const contentWidth = pageWidth - 96;

  // Colors
  const NAVY = '#172C46';
  const DARK_NAVY = '#091321';
  const GOLD = '#C6A66B';
  const PARCHMENT = '#F8F7F3';
  const BORDER = '#DCD7CA';
  const TEXT_DARK = '#172C46';
  const TEXT_MUTED = '#475569';
  const EMERALD = '#116948';
  const AMBER = '#B45309';

  // ---------------- PAGE 1: COVER PAGE ----------------
  doc.rect(0, 0, pageWidth, 235).fill(DARK_NAVY);
  doc.rect(0, 235, pageWidth, 5).fill(GOLD);

  doc
    .font(FONT_EN_BOLD)
    .fontSize(10)
    .fillColor(GOLD)
    .text('RUKN WALLET · ENTERPRISE FINANCIAL PLATFORM 2027', 48, 42, {
      width: contentWidth,
      align: 'left',
    });

  doc
    .font(FONT_EN_BOLD)
    .fontSize(9)
    .fillColor('#E2E8F0')
    .text(`${spec.docCode}  |  CLASSIFICATION: ${spec.classification}`, 48, 60, {
      width: contentWidth,
      align: 'left',
    });

  // Arabic Title on Cover
  const arTitleLines = wrapTextLogical(doc, spec.titleAr, contentWidth, FONT_AR_BOLD, 20, true);
  let coverY = 92;
  doc.font(FONT_AR_BOLD).fontSize(20).fillColor('#FFFFFF');
  for (const l of arTitleLines) {
    doc.text(toVisualPdfLine(l), 48, coverY, { width: contentWidth, align: 'right' });
    coverY += 27;
  }

  // English Title on Cover
  doc
    .font(FONT_EN_BOLD)
    .fontSize(16)
    .fillColor('#DFC690')
    .text(spec.titleEn, 48, coverY + 4, { width: contentWidth, align: 'left' });

  // Cover Body Summary Card
  let bodyCoverY = 270;
  doc.roundedRect(48, bodyCoverY, contentWidth, 128, 10).fillAndStroke(PARCHMENT, BORDER);

  doc.font(FONT_AR_REGULAR).fontSize(11).fillColor(TEXT_DARK);
  const subArLines = wrapTextLogical(doc, spec.subtitleAr, contentWidth - 32, FONT_AR_REGULAR, 11, true);
  let sY = bodyCoverY + 16;
  for (const l of subArLines.slice(0, 3)) {
    doc.text(toVisualPdfLine(l), 64, sY, { width: contentWidth - 32, align: 'right' });
    sY += 18;
  }

  doc
    .font(FONT_EN_REGULAR)
    .fontSize(10)
    .fillColor(TEXT_MUTED)
    .text(spec.subtitleEn, 64, bodyCoverY + 76, { width: contentWidth - 32, align: 'left' });

  bodyCoverY += 150;

  // Readiness Notice Banner if provided
  if (spec.readinessNotice) {
    doc.roundedRect(48, bodyCoverY, contentWidth, 64, 8).fillAndStroke('#FEF3C7', '#F59E0B');
    doc
      .font(FONT_EN_BOLD)
      .fontSize(9.5)
      .fillColor(AMBER)
      .text('GOVERNANCE & READINESS NOTICE', 62, bodyCoverY + 12, { width: contentWidth - 28 });
    doc
      .font(FONT_EN_REGULAR)
      .fontSize(9)
      .fillColor('#78350F')
      .text(spec.readinessNotice, 62, bodyCoverY + 28, { width: contentWidth - 28 });
    bodyCoverY += 84;
  }

  // Metadata Grid on Cover
  const metaRows: Array<[string, string]> = [
    ['Document Reference', spec.docCode],
    ['Platform Version', spec.version],
    ['Effective Date', spec.effectiveDate],
    ['Classification', spec.classification],
    ['Supported Currencies', 'ILS (2 dec) · USD (2 dec) · JOD (3 dec) · EGP (2 dec)'],
    ['Markets Covered', 'Palestine (+970/+972) & Egypt (+20)'],
    ['Developer Portal', 'https://developers.ruknwallet.com'],
  ];

  doc.roundedRect(48, bodyCoverY, contentWidth, metaRows.length * 24 + 16, 8).stroke(BORDER);
  metaRows.forEach(([k, v], idx) => {
    const ry = bodyCoverY + 10 + idx * 24;
    if (idx % 2 === 0) {
      doc.rect(49, ry - 3, contentWidth - 2, 22).fill('#F8FAFC');
    }
    doc.font(FONT_EN_BOLD).fontSize(9).fillColor(NAVY).text(k, 62, ry, { width: 170 });
    doc.font(FONT_MONO).fontSize(8.5).fillColor(TEXT_MUTED).text(v, 236, ry, { width: contentWidth - 196 });
  });

  // Table of Contents on Page 2
  doc.addPage();
  let y = 74;

  const ensureSpace = (needed: number) => {
    if (y + needed > pageHeight - 70) {
      doc.addPage();
      y = 74;
    }
  };

  doc.font(FONT_AR_BOLD).fontSize(15).fillColor(NAVY);
  doc.text(toVisualPdfLine('فهرس المحتويات'), 48, y, { width: contentWidth, align: 'right' });
  y += 22;
  doc.font(FONT_EN_BOLD).fontSize(12).fillColor(GOLD).text('TABLE OF CONTENTS', 48, y, { width: contentWidth });
  y += 20;
  doc.moveTo(48, y).lineTo(pageWidth - 48, y).strokeColor(GOLD).lineWidth(1.2).stroke();
  y += 14;

  spec.sections.forEach((sec, idx) => {
    ensureSpace(26);
    doc.font(FONT_EN_BOLD).fontSize(9.5).fillColor(NAVY).text(`${idx + 1}. ${sec.headingEn}`, 48, y, {
      width: contentWidth * 0.55,
    });
    doc.font(FONT_AR_REGULAR).fontSize(10).fillColor(TEXT_MUTED).text(toVisualPdfLine(sec.headingAr), 48, y - 1, {
      width: contentWidth,
      align: 'right',
    });
    y += 22;
  });

  // Render Each Content Section
  spec.sections.forEach((sec, idx) => {
    ensureSpace(80);
    y += 12;

    // Section Header Bar
    doc.roundedRect(48, y, contentWidth, 42, 6).fill(NAVY);
    doc
      .font(FONT_EN_BOLD)
      .fontSize(10)
      .fillColor(GOLD)
      .text(`${idx + 1}. ${sec.headingEn}`, 60, y + 7, { width: contentWidth - 24 });
    doc
      .font(FONT_AR_BOLD)
      .fontSize(11)
      .fillColor('#FFFFFF')
      .text(toVisualPdfLine(sec.headingAr), 60, y + 21, { width: contentWidth - 24, align: 'right' });
    y += 52;

    // Arabic Paragraphs
    if (sec.paragraphsAr) {
      for (const p of sec.paragraphsAr) {
        const lines = wrapTextLogical(doc, p, contentWidth, FONT_AR_REGULAR, 10, true);
        ensureSpace(lines.length * 16 + 8);
        doc.font(FONT_AR_REGULAR).fontSize(10).fillColor(TEXT_DARK);
        for (const l of lines) {
          doc.text(toVisualPdfLine(l), 48, y, { width: contentWidth, align: 'right' });
          y += 16;
        }
        y += 4;
      }
    }

    // English Paragraphs
    if (sec.paragraphsEn) {
      for (const p of sec.paragraphsEn) {
        doc.font(FONT_EN_REGULAR).fontSize(9.5);
        const h = doc.heightOfString(p, { width: contentWidth });
        ensureSpace(h + 8);
        doc.fillColor(TEXT_MUTED).text(p, 48, y, { width: contentWidth, align: 'left' });
        y += h + 6;
      }
    }

    // Arabic Bullets
    if (sec.bulletsAr) {
      for (const b of sec.bulletsAr) {
        const lines = wrapTextLogical(doc, `• ${b}`, contentWidth - 14, FONT_AR_REGULAR, 9.5, true);
        ensureSpace(lines.length * 15 + 4);
        doc.font(FONT_AR_REGULAR).fontSize(9.5).fillColor(EMERALD);
        for (const l of lines) {
          doc.text(toVisualPdfLine(l), 48, y, { width: contentWidth - 8, align: 'right' });
          y += 15;
        }
      }
      y += 4;
    }

    // English Bullets
    if (sec.bulletsEn) {
      for (const b of sec.bulletsEn) {
        const text = `• ${b}`;
        doc.font(FONT_EN_REGULAR).fontSize(9);
        const h = doc.heightOfString(text, { width: contentWidth - 14 });
        ensureSpace(h + 4);
        doc.fillColor(TEXT_MUTED).text(text, 58, y, { width: contentWidth - 14 });
        y += h + 4;
      }
      y += 4;
    }

    // Table
    if (sec.table && sec.table.rows.length > 0) {
      const cols = sec.table.headers.length;
      const colW = contentWidth / cols;
      ensureSpace(46);

      // Header
      doc.rect(48, y, contentWidth, 22).fill('#E8E2D2');
      sec.table.headers.forEach((hdr, ci) => {
        const x = 48 + ci * colW + 4;
        if (hasArabic(hdr)) {
          doc.font(FONT_AR_BOLD).fontSize(8.5).fillColor(NAVY).text(toVisualPdfLine(hdr), x, y + 5, {
            width: colW - 8,
            align: 'right',
          });
        } else {
          doc.font(FONT_EN_BOLD).fontSize(8.5).fillColor(NAVY).text(hdr, x, y + 6, {
            width: colW - 8,
            align: 'left',
          });
        }
      });
      y += 22;

      sec.table.rows.forEach((row, ri) => {
        ensureSpace(22);
        if (ri % 2 === 1) {
          doc.rect(48, y, contentWidth, 20).fill('#F8FAFC');
        }
        doc.rect(48, y, contentWidth, 20).strokeColor('#E2E8F0').lineWidth(0.5).stroke();
        row.forEach((cell, ci) => {
          const x = 48 + ci * colW + 4;
          const cellStr = String(cell ?? '');
          if (hasArabic(cellStr)) {
            doc.font(FONT_AR_REGULAR).fontSize(8).fillColor(TEXT_DARK).text(toVisualPdfLine(cellStr), x, y + 4, {
              width: colW - 8,
              align: 'right',
            });
          } else {
            doc.font(FONT_MONO).fontSize(7.8).fillColor(TEXT_DARK).text(cellStr, x, y + 5, {
              width: colW - 8,
              align: 'left',
            });
          }
        });
        y += 20;
      });
      y += 10;
    }

    // Code Block (HTTP / JSON / Curl)
    if (sec.codeBlock) {
      const codeLines = sec.codeBlock.content.split('\n');
      const boxHeight = Math.min(240, codeLines.length * 11 + 30);
      ensureSpace(boxHeight + 10);
      if (sec.codeBlock.title) {
        doc.font(FONT_EN_BOLD).fontSize(8.5).fillColor(NAVY).text(sec.codeBlock.title, 48, y);
        y += 13;
      }
      doc.roundedRect(48, y, contentWidth, boxHeight, 6).fill(DARK_NAVY);
      doc
        .font(FONT_MONO)
        .fontSize(7.6)
        .fillColor('#E2E8F0')
        .text(sec.codeBlock.content, 58, y + 10, {
          width: contentWidth - 20,
          height: boxHeight - 16,
        });
      y += boxHeight + 10;
    }
  });

  // Add running headers & footers to all pages except cover page
  const range = doc.bufferedPageRange();
  const totalPages = range.count;
  for (let p = 1; p < totalPages; p++) {
    doc.switchToPage(p);
    // Header
    doc
      .font(FONT_EN_BOLD)
      .fontSize(8)
      .fillColor(NAVY)
      .text(`RUKN WALLET · ${spec.docCode}`, 48, 28, { width: contentWidth / 2, lineBreak: false });
    doc
      .font(FONT_EN_BOLD)
      .fontSize(8)
      .fillColor(spec.classification === 'PARTNER CONFIDENTIAL' ? AMBER : EMERALD)
      .text(spec.classification, 48 + contentWidth / 2, 28, {
        width: contentWidth / 2,
        align: 'right',
        lineBreak: false,
      });
    doc.moveTo(48, 44).lineTo(pageWidth - 48, 44).strokeColor(BORDER).lineWidth(0.75).stroke();

    // Footer
    doc.moveTo(48, pageHeight - 44).lineTo(pageWidth - 48, pageHeight - 44).strokeColor(BORDER).lineWidth(0.75).stroke();
    doc
      .font(FONT_EN_REGULAR)
      .fontSize(8)
      .fillColor(TEXT_MUTED)
      .text(`AL RUKN WALLET Enterprise 2027 · ${spec.version}`, 48, pageHeight - 36, {
        width: contentWidth * 0.7,
        lineBreak: false,
      });
    doc
      .font(FONT_EN_BOLD)
      .fontSize(8)
      .fillColor(NAVY)
      .text(`Page ${p + 1} of ${totalPages}`, 48, pageHeight - 36, {
        width: contentWidth,
        align: 'right',
        lineBreak: false,
      });
  }

  const done = new Promise<void>((resolve, reject) => {
    doc.on('end', () => resolve());
    doc.on('error', reject);
  });
  doc.end();
  await done;

  await fs.promises.writeFile(spec.outputPath, Buffer.concat(chunks));
  return spec.outputPath;
}
