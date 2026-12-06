import { Currency, formatMinorUnits } from './ledgerEngine.ts';

export type ReceiptTxType =
  | 'P2P_TRANSFER'
  | 'AID_TRANSFER'
  | 'MERCHANT_PAYMENT'
  | 'BILL_PAYMENT'
  | 'FX_EXCHANGE'
  | 'EXTERNAL_API_TRANSFER';

export interface ConfirmedTransactionReceipt {
  receiptId: string;
  receiptNumber: string;
  txId: string;
  referenceNumber: string;
  externalTxId?: string;
  uid: string;
  txType: ReceiptTxType;
  channelLabel: string;
  beneficiaryName: string;
  maskedBeneficiaryAccount: string;
  currency: Currency;
  amountMinor: number;
  feeMinor: number;
  totalDebitMinor: number;
  remainingBalanceAfterMinor?: number;
  remainingBalanceCurrency?: Currency;
  sourceCurrency?: Currency;
  executedAtIso: string;
  statusLabel: string;
  txStatus: 'POSTED' | 'SETTLED';
  note?: string;
  alreadySaved?: boolean;
}

/**
 * Strictly masks sensitive account, wallet, or phone numbers while preserving
 * leading prefix and trailing digits for confident verification.
 */
export function maskSensitiveIdentifier(raw: string): string {
  const val = String(raw || '').trim();
  if (!val) return '****';

  // Hyphenated institutional identifiers like RKN-9910-4821 or WLT-4810-9921
  if (val.includes('-') && val.length >= 8) {
    const parts = val.split('-').filter(Boolean);
    if (parts.length >= 3) {
      return `${parts[0]}-****-${parts[parts.length - 1].slice(-4)}`;
    }
    if (parts.length === 2) {
      const tail = parts[1];
      return `${parts[0]}-****${tail.slice(-4)}`;
    }
  }

  // International phone E.164 (+970594344675)
  if (/^\+\d{7,18}$/.test(val)) {
    return `${val.slice(0, 5)}****${val.slice(-3)}`;
  }

  // Local phone or numeric wallet account (0594344675)
  if (/^\d{7,18}$/.test(val)) {
    return `${val.slice(0, 3)}****${val.slice(-3)}`;
  }

  if (val.length <= 4) {
    return `${val.slice(0, 1)}***`;
  }
  const head = val.slice(0, Math.min(3, Math.floor(val.length / 3)));
  const tail = val.slice(-Math.min(4, Math.max(2, Math.floor(val.length / 4))));
  return `${head}****${tail}`;
}

/**
 * Authoritative guard: a Success Modal is strictly prohibited unless the persisted
 * ledger transaction is settled/posted AND (when external API) the external dispatch settled.
 */
export function isReceiptEligibleForSuccessModal(
  tx: { status?: string; type?: string } | null | undefined,
  ext?: { status?: string } | null | undefined
): boolean {
  if (!tx || !tx.status) return false;
  const ledgerSettled = tx.status === 'POSTED' || tx.status === 'SETTLED';
  if (!ledgerSettled) return false;
  if (tx.type === 'EXTERNAL_API_TRANSFER') {
    return Boolean(ext && ext.status === 'SETTLED');
  }
  return true;
}

export function formatReceiptTimestampAr(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat('en-GB', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(dt);
  } catch {
    return dt.toISOString().replace('T', ' ').slice(0, 19);
  }
}

/**
 * Pure TypeScript binary PDF 1.4 builder wrapping a high-resolution JPEG raster
 * onto an A4 portrait page (595.28 x 841.89 pt). Guarantees crisp RTL Arabic
 * shaping from HTML Canvas + loaded Cairo font with zero broken font glyphs.
 */
export function buildSingleImagePdf(jpegBytes: Uint8Array, widthPx: number, heightPx: number): Uint8Array {
  if (!(jpegBytes instanceof Uint8Array) || jpegBytes.length === 0) {
    throw new Error('بيانات صورة الإيصال فارغة');
  }
  const wPx = Math.max(1, Math.trunc(widthPx));
  const hPx = Math.max(1, Math.trunc(heightPx));
  const pageWidthPt = 595.28;
  const pageHeightPt = 841.89;

  const encoder = new TextEncoder();
  const contentStreamStr = `q\n${pageWidthPt.toFixed(2)} 0 0 ${pageHeightPt.toFixed(2)} 0 0 cm\n/Im0 Do\nQ\n`;
  const contentStreamBytes = encoder.encode(contentStreamStr);

  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let cursor = 0;

  const pushStr = (s: string) => {
    const b = encoder.encode(s);
    chunks.push(b);
    cursor += b.length;
  };
  const pushBytes = (b: Uint8Array) => {
    chunks.push(b);
    cursor += b.length;
  };

  pushStr('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');

  // 1: Catalog
  offsets.push(cursor);
  pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  // 2: Pages
  offsets.push(cursor);
  pushStr('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');

  // 3: Page
  offsets.push(cursor);
  pushStr(
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidthPt.toFixed(2)} ${pageHeightPt.toFixed(2)}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`
  );

  // 4: Image XObject (DCTDecode JPEG)
  offsets.push(cursor);
  pushStr(
    `4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${wPx} /Height ${hPx} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`
  );
  pushBytes(jpegBytes);
  pushStr('\nendstream\nendobj\n');

  // 5: Page Content Stream
  offsets.push(cursor);
  pushStr(`5 0 obj\n<< /Length ${contentStreamBytes.length} >>\nstream\n`);
  pushBytes(contentStreamBytes);
  pushStr('\nendstream\nendobj\n');

  // Xref
  const xrefStart = cursor;
  pushStr(`xref\n0 ${offsets.length + 1}\n`);
  pushStr('0000000000 65535 f \n');
  for (const off of offsets) {
    pushStr(`${String(off).padStart(10, '0')} 00000 n \n`);
  }

  pushStr(
    `trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`
  );

  const totalLen = chunks.reduce((acc, c) => acc + c.length, 0);
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

export async function generateOfficialReceiptPdfBlob(
  receipt: ConfirmedTransactionReceipt
): Promise<{ blob: Blob; filename: string }> {
  if (typeof document === 'undefined') {
    throw new Error('توليد PDF متاح في بيئة المتصفح فقط');
  }

  if (document.fonts && document.fonts.ready) {
    await document.fonts.ready.catch(() => undefined);
  }

  // A4 crisp 2x portrait canvas
  const W = 1240;
  const H = 1754;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('تعذر تهيئة محرك رسم الإيصال الرسمي');
  }

  // Palette constants
  const NAVY_DEEP = '#0F1E32';
  const NAVY = '#172C46';
  const GOLD = '#C6A66B';
  const GOLD_SOFT = '#DFC690';
  const IVORY = '#F8F7F3';
  const WHITE = '#FFFFFF';
  const EMERALD = '#0E9F6E';

  // 1. Ivory paper base
  ctx.fillStyle = IVORY;
  ctx.fillRect(0, 0, W, H);

  // Subtle geometric border frame
  ctx.strokeStyle = 'rgba(198, 166, 107, 0.45)';
  ctx.lineWidth = 3;
  drawRoundedRect(ctx, 44, 44, W - 88, H - 88, 28);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(23, 44, 70, 0.14)';
  ctx.lineWidth = 1.5;
  drawRoundedRect(ctx, 56, 56, W - 112, H - 112, 22);
  ctx.stroke();

  // 2. Royal Navy Luxury Header
  const headerH = 290;
  const grad = ctx.createLinearGradient(56, 56, W - 56, 56 + headerH);
  grad.addColorStop(0, NAVY_DEEP);
  grad.addColorStop(1, NAVY);
  ctx.fillStyle = grad;
  drawRoundedRect(ctx, 56, 56, W - 112, headerH, 22);
  ctx.fill();

  // Champagne gold accent stripe bottom of header
  ctx.fillStyle = GOLD;
  ctx.fillRect(88, 56 + headerH - 6, W - 176, 4);

  // Brand Emblem Box (Top Right in RTL visual balance)
  const emblemX = W - 210;
  const emblemY = 112;
  ctx.fillStyle = 'rgba(198, 166, 107, 0.16)';
  drawRoundedRect(ctx, emblemX, emblemY, 114, 114, 22);
  ctx.fill();
  ctx.strokeStyle = GOLD;
  ctx.lineWidth = 2.5;
  drawRoundedRect(ctx, emblemX, emblemY, 114, 114, 22);
  ctx.stroke();

  // Draw RUKN Vault Arch inside Emblem
  ctx.strokeStyle = GOLD_SOFT;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(emblemX + 30, emblemY + 86);
  ctx.lineTo(emblemX + 30, emblemY + 46);
  ctx.arc(emblemX + 57, emblemY + 46, 27, Math.PI, 0, false);
  ctx.lineTo(emblemX + 84, emblemY + 86);
  ctx.stroke();
  ctx.fillStyle = GOLD;
  ctx.beginPath();
  ctx.arc(emblemX + 57, emblemY + 56, 7, 0, Math.PI * 2);
  ctx.fill();

  // Header Titles (RTL aligned right)
  ctx.direction = 'rtl';
  ctx.textAlign = 'right';
  ctx.fillStyle = WHITE;
  ctx.font = '800 42px Cairo, sans-serif';
  ctx.fillText('محفظة الركن المالية', W - 238, 156);

  ctx.fillStyle = GOLD_SOFT;
  ctx.font = '700 22px "JetBrains Mono", sans-serif';
  ctx.fillText('AL RUKN FINANCIAL WALLET', W - 238, 198);

  ctx.fillStyle = 'rgba(255,255,255,0.78)';
  ctx.font = '600 22px Cairo, sans-serif';
  ctx.fillText('إيصال تحويل مالي رسمي موثق · Official Financial Receipt', W - 238, 240);

  // Left Badge in Header: Receipt Number + Verified Pill-Free Tag
  ctx.direction = 'ltr';
  ctx.textAlign = 'left';
  ctx.fillStyle = GOLD;
  ctx.font = '700 18px "JetBrains Mono", monospace';
  ctx.fillText('RECEIPT NO.', 100, 134);
  ctx.fillStyle = WHITE;
  ctx.font = '700 23px "JetBrains Mono", monospace';
  ctx.fillText(receipt.receiptNumber, 100, 168);

  // Green Completed Status Stamp Box
  ctx.fillStyle = 'rgba(14, 159, 110, 0.22)';
  drawRoundedRect(ctx, 100, 196, 250, 48, 10);
  ctx.fill();
  ctx.strokeStyle = EMERALD;
  ctx.lineWidth = 2;
  drawRoundedRect(ctx, 100, 196, 250, 48, 10);
  ctx.stroke();
  ctx.fillStyle = '#6EE7B7';
  ctx.direction = 'rtl';
  ctx.textAlign = 'center';
  ctx.font = '700 22px Cairo, sans-serif';
  ctx.fillText('✓  مكتملة بنجاح', 225, 228);

  // 3. Center Headline Card (Amount Summary)
  const cardTop = 384;
  ctx.fillStyle = WHITE;
  drawRoundedRect(ctx, 88, cardTop, W - 176, 236, 20);
  ctx.fill();
  ctx.strokeStyle = 'rgba(198, 166, 107, 0.55)';
  ctx.lineWidth = 2;
  drawRoundedRect(ctx, 88, cardTop, W - 176, 236, 20);
  ctx.stroke();

  ctx.direction = 'rtl';
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(23, 44, 70, 0.65)';
  ctx.font = '700 24px Cairo, sans-serif';
  ctx.fillText('تمت الحوالة المالية بنجاح — المبلغ المحوّل', W / 2, cardTop + 56);

  ctx.direction = 'ltr';
  ctx.fillStyle = NAVY;
  ctx.font = '700 64px "JetBrains Mono", Cairo, sans-serif';
  ctx.fillText(formatMinorUnits(receipt.amountMinor, receipt.currency), W / 2, cardTop + 136);

  ctx.direction = 'rtl';
  ctx.fillStyle = EMERALD;
  ctx.font = '700 22px Cairo, sans-serif';
  ctx.fillText(`قناة التنفيذ: ${receipt.channelLabel}`, W / 2, cardTop + 194);

  // 4. Structured Transaction Details Table
  const tableTop = 656;
  const rows: Array<{ label: string; value: string; mono?: boolean; highlight?: boolean }> = [
    { label: 'رقم العملية (Transaction ID)', value: receipt.txId, mono: true },
    { label: 'رقم المرجع المالي', value: receipt.referenceNumber, mono: true },
    ...(receipt.externalTxId
      ? [{ label: 'مرجع الشبكة الشريكة (External API)', value: receipt.externalTxId, mono: true }]
      : []),
    { label: 'اسم المستفيد', value: receipt.beneficiaryName },
    { label: 'حساب / محفظة المستفيد', value: receipt.maskedBeneficiaryAccount, mono: true },
    { label: 'المبلغ المحوّل', value: formatMinorUnits(receipt.amountMinor, receipt.currency), mono: true },
    {
      label: 'رسوم الحوالة',
      value:
        receipt.feeMinor > 0
          ? formatMinorUnits(receipt.feeMinor, receipt.sourceCurrency || receipt.currency)
          : `0.00 (معفى)`,
      mono: true,
    },
    {
      label: 'إجمالي المبلغ المخصوم',
      value: formatMinorUnits(receipt.totalDebitMinor, receipt.sourceCurrency || receipt.currency),
      mono: true,
      highlight: true,
    },
    ...(typeof receipt.remainingBalanceAfterMinor === 'number'
      ? [
          {
            label: 'الرصيد المتبقي بعد العملية',
            value: formatMinorUnits(
              receipt.remainingBalanceAfterMinor,
              receipt.remainingBalanceCurrency || receipt.sourceCurrency || receipt.currency
            ),
            mono: true,
          },
        ]
      : []),
    { label: 'تاريخ ووقت تنفيذ العملية', value: formatReceiptTimestampAr(receipt.executedAtIso), mono: true },
    { label: 'حالة العملية', value: receipt.statusLabel || 'مكتملة بنجاح' },
    ...(receipt.note ? [{ label: 'ملاحظة / بيان العملية', value: receipt.note }] : []),
  ];

  const rowH = rows.length > 10 ? 58 : 66;
  const tableH = rows.length * rowH + 28;
  ctx.fillStyle = WHITE;
  drawRoundedRect(ctx, 88, tableTop, W - 176, tableH, 20);
  ctx.fill();
  ctx.strokeStyle = 'rgba(23, 44, 70, 0.12)';
  ctx.lineWidth = 1.5;
  drawRoundedRect(ctx, 88, tableTop, W - 176, tableH, 20);
  ctx.stroke();

  rows.forEach((row, idx) => {
    const ry = tableTop + 14 + idx * rowH;
    if (row.highlight) {
      ctx.fillStyle = 'rgba(198, 166, 107, 0.14)';
      drawRoundedRect(ctx, 108, ry + 4, W - 216, rowH - 8, 12);
      ctx.fill();
    } else if (idx % 2 === 1) {
      ctx.fillStyle = 'rgba(248, 247, 243, 0.85)';
      drawRoundedRect(ctx, 108, ry + 4, W - 216, rowH - 8, 10);
      ctx.fill();
    }

    if (idx < rows.length - 1) {
      ctx.strokeStyle = 'rgba(23, 44, 70, 0.07)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(116, ry + rowH);
      ctx.lineTo(W - 116, ry + rowH);
      ctx.stroke();
    }

    // Label (Right)
    ctx.direction = 'rtl';
    ctx.textAlign = 'right';
    ctx.fillStyle = row.highlight ? NAVY : 'rgba(23, 44, 70, 0.70)';
    ctx.font = row.highlight ? '800 22px Cairo, sans-serif' : '600 21px Cairo, sans-serif';
    ctx.fillText(row.label, W - 130, ry + 42);

    // Value (Left)
    ctx.direction = row.mono ? 'ltr' : 'rtl';
    ctx.textAlign = 'left';
    ctx.fillStyle = row.label === 'حالة العملية' ? EMERALD : row.highlight ? NAVY_DEEP : NAVY;
    ctx.font = row.mono
      ? row.highlight
        ? '700 24px "JetBrains Mono", sans-serif'
        : '600 21px "JetBrains Mono", sans-serif'
      : '700 22px Cairo, sans-serif';
    ctx.fillText(row.value.slice(0, 56), 130, ry + 42);
  });

  // 5. Official Verification Footer & Golden Seal
  const footerY = Math.max(tableTop + tableH + 46, H - 255);
  ctx.fillStyle = NAVY_DEEP;
  drawRoundedRect(ctx, 88, footerY, W - 176, 154, 18);
  ctx.fill();

  // Official Stamp Circle (Left)
  const sealCx = 186;
  const sealCy = footerY + 77;
  ctx.strokeStyle = GOLD;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(sealCx, sealCy, 52, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(198, 166, 107, 0.45)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(sealCx, sealCy, 42, 0, Math.PI * 2);
  ctx.stroke();

  ctx.direction = 'ltr';
  ctx.textAlign = 'center';
  ctx.fillStyle = GOLD_SOFT;
  ctx.font = '700 14px "JetBrains Mono", sans-serif';
  ctx.fillText('AL RUKN', sealCx, sealCy - 8);
  ctx.fillStyle = WHITE;
  ctx.font = '700 13px "JetBrains Mono", sans-serif';
  ctx.fillText('VERIFIED', sealCx, sealCy + 14);

  // Footer verification text (Right)
  ctx.direction = 'rtl';
  ctx.textAlign = 'right';
  ctx.fillStyle = GOLD_SOFT;
  ctx.font = '700 22px Cairo, sans-serif';
  ctx.fillText('وثيقة مالية صادرة وموثقة من دفتر الأستاذ المركزي — محفظة الركن المالية', W - 122, footerY + 58);

  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.font = '500 18px Cairo, sans-serif';
  ctx.fillText(
    'هذا الإيصال صالح كمرجع رسمي للمراجعة والطباعة وتم التحقق من تسويته في الخادم قبل الإصدار.',
    W - 122,
    footerY + 96
  );

  ctx.direction = 'ltr';
  ctx.textAlign = 'right';
  ctx.fillStyle = 'rgba(198, 166, 107, 0.85)';
  ctx.font = '500 16px "JetBrains Mono", monospace';
  ctx.fillText(`LEDGER HASH REF: ${receipt.txId} · ${receipt.referenceNumber}`, W - 122, footerY + 128);

  const jpegBlob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (b) resolve(b);
        else reject(new Error('تعذر تصدير صورة الإيصال'));
      },
      'image/jpeg',
      0.94
    );
  });

  const jpegBytes = new Uint8Array(await jpegBlob.arrayBuffer());
  const pdfBytes = buildSingleImagePdf(jpegBytes, W, H);
  const safeRef = (receipt.referenceNumber || receipt.txId).replace(/[^a-zA-Z0-9_-]/g, '');

  const safeBuffer = new Uint8Array(pdfBytes).buffer;
  return {
    blob: new Blob([safeBuffer], { type: 'application/pdf' }),
    filename: `RUKN-RECEIPT-${safeRef}.pdf`,
  };
}

export async function downloadOfficialReceiptPdf(receipt: ConfirmedTransactionReceipt): Promise<string> {
  const { blob, filename } = await generateOfficialReceiptPdfBlob(receipt);
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return filename;
}
