import {
  Bill,
  DEFAULT_PROPERTY_ADDRESS,
  formatCurrency,
  formatDisplayDate,
  formatKwh,
  formatReading,
  formatWholeCurrency,
  getAmountPaid,
  getBillPaymentStatus,
  getRemainingBalance,
  getRoundedTotalDue,
} from './billing';

export interface RenderInvoiceImageOptions {
  bill: Bill;
  unitAddress?: string;
  showPaidWatermark?: boolean;
  pixelRatio?: number;
}

const LEAF_SVG_PATH =
  'M17 8C8 10 5.9 16.17 3.82 21.34L5.71 22l1-2.3A4.49 4.49 0 0 0 8 20C19 20 22 3 22 3c-1 2-8 2.25-13 3.25S2 11.5 2 13.5s1.75 3.75 1.75 3.75C7 8 17 8 17 8z';

const FONT_SERIF = '"Cormorant Garamond", Georgia, "Times New Roman", serif';
const FONT_SANS = '"DM Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
const FONT_CURRENCY =
  '"Noto Sans", "DM Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif';
const FONT_SCRIPT = '"Caveat", "Brush Script MT", cursive';
const FONT_HEADING = '"Montserrat", "DM Sans", -apple-system, sans-serif';

interface TableRowSpec {
  label: string;
  value: string;
  bg: string;
  labelColor: string;
  valueColor: string;
  labelFont: string;
  valueFont: string;
  paddingY: number;
  labelLines?: string[];
  rowHeight?: number;
}

/**
 * Detects iOS / iPadOS browsers where <a download="blob:..."> does not save directly to Photos.
 */
export function isIosDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

/**
 * Generates a clean, filesystem-safe filename for a downloaded invoice PNG.
 */
export function buildInvoiceFilename(bill: Bill): string {
  const safeUnit = (bill.unit || 'UNIT').replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  const safePeriod = (bill.billingPeriod || 'Statement')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 28);
  return `Calibara_Invoice_${safeUnit || 'Unit'}_${safePeriod || 'Bill'}.png`;
}

/**
 * Verifies a Blob starts with the official 8-byte PNG signature (89 50 4E 47 0D 0A 1A 0A).
 */
export async function verifyPngBlobIntegrity(blob: Blob | null): Promise<boolean> {
  if (!blob || blob.size < 1024) return false;
  try {
    const headerBuf = await blob.slice(0, 8).arrayBuffer();
    const bytes = new Uint8Array(headerBuf);
    const pngSig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    for (let i = 0; i < pngSig.length; i++) {
      if (bytes[i] !== pngSig[i]) return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function waitForInvoiceFonts(): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts) return;
  try {
    const loads = [
      document.fonts.load('600 25px "Cormorant Garamond"'),
      document.fonts.load('700 20px "Caveat"'),
      document.fonts.load('600 12px "DM Sans"'),
      document.fonts.load('700 14px "Montserrat"'),
      document.fonts.load('700 14px "Noto Sans"'),
      document.fonts.ready,
    ];
    await Promise.race([
      Promise.allSettled(loads),
      new Promise((resolve) => setTimeout(resolve, 1500)),
    ]);
  } catch {
    // Proceed with fallback system fonts if document.fonts fails
  }
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number
): void {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function measureTrackedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  trackingPx: number
): number {
  if (!text) return 0;
  const chars = Array.from(text);
  let width = 0;
  for (let i = 0; i < chars.length; i++) {
    width += ctx.measureText(chars[i]).width;
    if (i < chars.length - 1) width += trackingPx;
  }
  return width;
}

function drawCenteredTrackedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  centerX: number,
  y: number,
  trackingPx: number
): void {
  const chars = Array.from(text);
  const totalWidth = measureTrackedText(ctx, text, trackingPx);
  let cursorX = centerX - totalWidth / 2;
  ctx.save();
  ctx.textAlign = 'left';
  for (let i = 0; i < chars.length; i++) {
    ctx.fillText(chars[i], cursorX, y);
    cursorX += ctx.measureText(chars[i]).width + trackingPx;
  }
  ctx.restore();
}

function drawLeftTrackedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  trackingPx: number
): void {
  const chars = Array.from(text);
  let cursorX = x;
  ctx.textAlign = 'left';
  for (let i = 0; i < chars.length; i++) {
    ctx.fillText(chars[i], cursorX, y);
    cursorX += ctx.measureText(chars[i]).width + trackingPx;
  }
}

function drawRightTrackedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  rightX: number,
  y: number,
  trackingPx: number
): void {
  const totalWidth = measureTrackedText(ctx, text, trackingPx);
  drawLeftTrackedText(ctx, text, rightX - totalWidth, y, trackingPx);
}

function wrapTextLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const clean = (text || '').trim();
  if (!clean) return [''];
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) {
        lines.push(current);
      }
      // Handle exceptionally long single token
      if (ctx.measureText(word).width > maxWidth) {
        let chunk = '';
        for (const ch of Array.from(word)) {
          if (ctx.measureText(chunk + ch).width > maxWidth && chunk) {
            lines.push(chunk);
            chunk = ch;
          } else {
            chunk += ch;
          }
        }
        current = chunk;
      } else {
        current = word;
      }
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : [''];
}

function drawBuildingIllustration(
  ctx: CanvasRenderingContext2D,
  centerX: number,
  topY: number,
  size: number
): void {
  const scale = size / 48;
  ctx.save();
  ctx.translate(centerX - size / 2, topY);
  ctx.scale(scale, scale);

  ctx.strokeStyle = '#2C332B';
  ctx.fillStyle = '#2C332B';
  ctx.lineWidth = 1.8;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Pitched Roof with overhang
  ctx.beginPath();
  ctx.moveTo(6, 20);
  ctx.lineTo(24, 6);
  ctx.lineTo(42, 20);
  ctx.stroke();

  // Chimney
  ctx.beginPath();
  ctx.moveTo(10, 17);
  ctx.lineTo(10, 10);
  ctx.lineTo(14, 10);
  ctx.lineTo(14, 14);
  ctx.stroke();

  // Gable attic windows
  ctx.strokeRect(22, 11, 4, 4);
  ctx.strokeRect(17, 15, 3.5, 3.5);
  ctx.strokeRect(27.5, 15, 3.5, 3.5);

  // Main frame & floor divider
  ctx.strokeRect(10, 20, 28, 22);
  ctx.beginPath();
  ctx.moveTo(10, 31);
  ctx.lineTo(38, 31);
  ctx.stroke();

  // 2nd floor windows
  const windows: Array<[number, number]> = [
    [14, 23],
    [29, 23],
    [14, 34],
    [29, 34],
  ];
  for (const [wx, wy] of windows) {
    ctx.strokeRect(wx, wy, 5, 5);
    ctx.beginPath();
    ctx.moveTo(wx + 2.5, wy);
    ctx.lineTo(wx + 2.5, wy + 5);
    ctx.moveTo(wx, wy + 2.5);
    ctx.lineTo(wx + 5, wy + 2.5);
    ctx.stroke();
  }

  // Door & knob
  ctx.strokeRect(22, 33, 4, 9);
  ctx.beginPath();
  ctx.arc(24.5, 37.5, 0.7, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

function drawBotanicalLeaf(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  mirrored: boolean
): void {
  if (typeof Path2D === 'undefined') return;
  try {
    ctx.save();
    ctx.translate(x, y);
    if (mirrored) {
      ctx.scale(-1, 1);
    }
    ctx.rotate((-15 * Math.PI) / 180);
    const scale = size / 24;
    ctx.scale(scale, scale);
    ctx.translate(-12, -12);
    ctx.fillStyle = '#435245';
    ctx.fill(new Path2D(LEAF_SVG_PATH));
    ctx.restore();
  } catch {
    // Graceful no-op on environments without Path2D SVG string support
  }
}

/**
 * Renders the Calibara Apartment invoice directly onto an HTML5 2D Canvas and returns a
 * guaranteed-valid, high-resolution PNG Blob (completely immune to html-to-image / SVG foreignObject corruption).
 */
export async function renderInvoiceToPngBlob({
  bill,
  unitAddress,
  showPaidWatermark = false,
  pixelRatio = 2.5,
}: RenderInvoiceImageOptions): Promise<Blob> {
  await waitForInvoiceFonts();

  const cardWidth = 420;
  const padX = 28;
  const padTop = 28;
  const padBottom = 28;
  const innerWidth = cardWidth - padX * 2;
  const centerX = cardWidth / 2;

  const displayAddress = (bill.propertyAddress || unitAddress || DEFAULT_PROPERTY_ADDRESS).toUpperCase();
  const roundedTotalDue = getRoundedTotalDue(bill);
  const paymentStatus = getBillPaymentStatus(bill);
  const amountPaid = getAmountPaid(bill);
  const remainingBalance = getRemainingBalance(bill);

  // Build table rows specification
  const rows: TableRowSpec[] = [
    {
      label: 'Last Electricity Submeter Reading',
      value: formatReading(bill.lastReading),
      bg: '#EFECE6',
      labelColor: '#2C332B',
      valueColor: '#2C332B',
      labelFont: `500 12px ${FONT_SANS}`,
      valueFont: `600 12px ${FONT_CURRENCY}`,
      paddingY: 8,
    },
    {
      label: 'Current Reading',
      value: formatReading(bill.currentReading),
      bg: '#EFECE6',
      labelColor: '#2C332B',
      valueColor: '#2C332B',
      labelFont: `500 12px ${FONT_SANS}`,
      valueFont: `600 12px ${FONT_CURRENCY}`,
      paddingY: 8,
    },
    {
      label: 'Total Consumption',
      value: formatKwh(bill.consumptionKwh),
      bg: '#EFECE6',
      labelColor: '#2C332B',
      valueColor: '#2C332B',
      labelFont: `500 12px ${FONT_SANS}`,
      valueFont: `600 12px ${FONT_CURRENCY}`,
      paddingY: 8,
    },
    {
      label: 'Per kWh',
      value: formatCurrency(bill.ratePerKwh),
      bg: '#EFECE6',
      labelColor: '#2C332B',
      valueColor: '#2C332B',
      labelFont: `500 12px ${FONT_SANS}`,
      valueFont: `600 12px ${FONT_CURRENCY}`,
      paddingY: 8,
    },
  ];

  // Rent, additional charges, and previous unpaid balance rollover items
  if (bill.rentItems && bill.rentItems.length > 0) {
    for (const item of bill.rentItems) {
      const isRollover = Boolean(item.isRollover);
      rows.push({
        label: item.description || (isRollover ? 'Previous Unpaid Balance' : 'Rent / Charge'),
        value: formatCurrency(item.amount),
        bg: isRollover ? '#F5EBD6' : '#EFECE6',
        labelColor: isRollover ? '#5A3A12' : '#2C332B',
        valueColor: isRollover ? '#5A3A12' : '#2C332B',
        labelFont: `${isRollover ? '700' : '500'} 12px ${FONT_SANS}`,
        valueFont: `${isRollover ? '700' : '600'} 12px ${FONT_CURRENCY}`,
        paddingY: 8,
      });
    }
  }

  // Electricity subtotal row
  rows.push({
    label: 'Total Electricity Bill',
    value: formatCurrency(bill.electricityTotal),
    bg: '#DFDDD4',
    labelColor: '#2C332B',
    valueColor: '#2C332B',
    labelFont: `600 12px ${FONT_SANS}`,
    valueFont: `700 12px ${FONT_CURRENCY}`,
    paddingY: 10,
  });

  // Grand total row (always whole peso rounded up)
  rows.push({
    label: 'TOTAL AMOUNT DUE',
    value: formatWholeCurrency(roundedTotalDue),
    bg: '#CCC8B8',
    labelColor: '#2C332B',
    valueColor: '#2C332B',
    labelFont: `700 12.5px ${FONT_HEADING}`,
    valueFont: `800 16px ${FONT_CURRENCY}`,
    paddingY: 12,
  });

  // Partial payment breakdown if applicable
  if (paymentStatus === 'PARTIAL' && amountPaid > 0) {
    const paidText = Number.isInteger(amountPaid)
      ? `- ₱${amountPaid.toLocaleString('en-US', { maximumFractionDigits: 0 })}`
      : `- ${formatCurrency(amountPaid)}`;

    rows.push({
      label: `Less: Amount Paid (${bill.paymentProof?.paymentMethod || 'Partial'})`,
      value: paidText,
      bg: '#E8E4DA',
      labelColor: '#064E3B',
      valueColor: '#064E3B',
      labelFont: `600 12px ${FONT_SANS}`,
      valueFont: `700 12px ${FONT_CURRENCY}`,
      paddingY: 9,
    });

    rows.push({
      label: 'REMAINING BALANCE DUE',
      value: formatWholeCurrency(remainingBalance),
      bg: '#2C332B',
      labelColor: '#FDE68A',
      valueColor: '#FDE68A',
      labelFont: `700 12px ${FONT_HEADING}`,
      valueFont: `800 16px ${FONT_CURRENCY}`,
      paddingY: 12,
    });
  }

  // Create scratch context to measure wrapped lines accurately before allocating final canvas
  const measureCanvas = document.createElement('canvas');
  const mCtx = measureCanvas.getContext('2d');
  if (!mCtx) {
    throw new Error('Canvas 2D context is not available in this browser.');
  }

  // Measure address lines
  mCtx.font = `500 9.5px ${FONT_SANS}`;
  const addressFull = `ADDRESS: ${displayAddress}`;
  const addressLines =
    measureTrackedText(mCtx, addressFull, 1.8) <= innerWidth
      ? [addressFull]
      : wrapTextLines(mCtx, addressFull, innerWidth - 16);

  // Measure billing period lines (auto-scale script size slightly so typical periods stay on 1 crisp line with leaves)
  const periodText = bill.billingPeriod || 'Current Billing Period';
  const maxSingleLinePeriodWidth = innerWidth - 44;
  let periodFontSize = 20;
  mCtx.font = `700 ${periodFontSize}px ${FONT_SCRIPT}`;
  while (periodFontSize > 16 && mCtx.measureText(periodText).width > maxSingleLinePeriodWidth) {
    periodFontSize -= 1;
    mCtx.font = `700 ${periodFontSize}px ${FONT_SCRIPT}`;
  }
  const periodLines = wrapTextLines(mCtx, periodText, maxSingleLinePeriodWidth);

  // Measure each table row height
  const tableHeaderHeight = 32;
  let tableRowsTotalHeight = 0;
  for (const row of rows) {
    mCtx.font = row.valueFont;
    const valueWidth = mCtx.measureText(row.value).width;
    const maxLabelWidth = Math.max(120, innerWidth - 28 - valueWidth - 14);
    mCtx.font = row.labelFont;
    const lines = wrapTextLines(mCtx, row.label, maxLabelWidth);
    const lineHeight = 16;
    const contentHeight = Math.max(lineHeight, lines.length * lineHeight);
    row.labelLines = lines;
    row.rowHeight = contentHeight + row.paddingY * 2;
    tableRowsTotalHeight += row.rowHeight;
  }

  // Compute exact dynamic logical height
  const headerBlockHeight =
    48 + // Building icon
    10 +
    28 + // CALIBARA
    24 + // APARTMENT
    8 +
    addressLines.length * 14 +
    14 + // top divider margin
    1 +
    14 +
    28 + // INVOICE
    6 +
    periodLines.length * 24 +
    10 +
    28 + // Unit pill badge
    14;

  const tableTotalHeight = tableHeaderHeight + tableRowsTotalHeight;
  const footerHeight = 16 + 1 + 14 + 22 + 16 + 16;
  const totalHeight = Math.ceil(padTop + headerBlockHeight + tableTotalHeight + footerHeight + padBottom);

  // Allocate final high-DPI canvas
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(cardWidth * pixelRatio);
  canvas.height = Math.round(totalHeight * pixelRatio);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize 2D drawing context.');
  }

  ctx.scale(pixelRatio, pixelRatio);
  ctx.textBaseline = 'middle';

  // 1. Warm paper background + outer border
  ctx.fillStyle = '#F7F5F0';
  ctx.fillRect(0, 0, cardWidth, totalHeight);
  ctx.strokeStyle = '#E0DBD0';
  ctx.lineWidth = 1;
  ctx.strokeRect(0.5, 0.5, cardWidth - 1, totalHeight - 1);

  let y = padTop;

  // 2. Building Illustration
  drawBuildingIllustration(ctx, centerX, y, 48);
  y += 48 + 10;

  // 3. CALIBARA APARTMENT Title
  ctx.fillStyle = '#2C332B';
  ctx.font = `600 25px ${FONT_SERIF}`;
  drawCenteredTrackedText(ctx, 'CALIBARA', centerX, y + 12, 5.5);
  y += 28;

  ctx.font = `600 21px ${FONT_SERIF}`;
  drawCenteredTrackedText(ctx, 'APARTMENT', centerX, y + 10, 5.5);
  y += 24 + 8;

  ctx.font = `500 9.5px ${FONT_SANS}`;
  for (const line of addressLines) {
    if (addressLines.length === 1) {
      drawCenteredTrackedText(ctx, line, centerX, y + 6, 1.8);
    } else {
      ctx.textAlign = 'center';
      ctx.fillText(line, centerX, y + 6);
    }
    y += 14;
  }

  // Top Divider Line
  y += 14;
  ctx.save();
  ctx.globalAlpha = 0.75;
  ctx.fillStyle = '#2C332B';
  ctx.fillRect(padX, y, innerWidth, 1);
  ctx.restore();
  y += 1 + 14;

  // 4. INVOICE Heading
  ctx.fillStyle = '#2C332B';
  ctx.font = `600 25px ${FONT_SERIF}`;
  drawCenteredTrackedText(ctx, 'INVOICE', centerX, y + 12, 8.5);
  y += 28 + 6;

  // Billing period with flanking botanical leaves
  ctx.font = `700 ${periodFontSize}px ${FONT_SCRIPT}`;
  ctx.fillStyle = '#2C332B';
  ctx.textAlign = 'center';
  const firstPeriodLineWidth = ctx.measureText(periodLines[0]).width;
  const leafOffset = Math.min(innerWidth / 2 - 10, firstPeriodLineWidth / 2 + 16);
  const firstLineCenterY = y + 11;
  drawBotanicalLeaf(ctx, centerX - leafOffset, firstLineCenterY, 14, false);
  drawBotanicalLeaf(ctx, centerX + leafOffset, firstLineCenterY, 14, true);

  for (const pLine of periodLines) {
    ctx.fillText(pLine, centerX, y + 11);
    y += 24;
  }

  y += 10;

  // Dark Charcoal Unit Pill Badge
  const unitText = (bill.unit || 'UNIT').toUpperCase();
  ctx.font = `700 13px ${FONT_SANS}`;
  const unitTextWidth = measureTrackedText(ctx, unitText, 2.0);
  const pillWidth = Math.max(96, unitTextWidth + 44);
  const pillHeight = 26;
  const pillX = centerX - pillWidth / 2;

  ctx.fillStyle = '#2C332B';
  drawRoundedRectPath(ctx, pillX, y, pillWidth, pillHeight, pillHeight / 2);
  ctx.fill();

  ctx.fillStyle = '#FFFFFF';
  drawCenteredTrackedText(ctx, unitText, centerX, y + pillHeight / 2 + 0.5, 2.0);
  y += 28 + 14;

  // 5. DESCRIPTION | AMOUNT Table
  const tableX = padX;
  const tableTopY = y;

  // Table Header
  ctx.fillStyle = '#2C332B';
  ctx.fillRect(tableX, y, innerWidth, tableHeaderHeight);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = `700 11px ${FONT_SANS}`;
  drawLeftTrackedText(ctx, 'DESCRIPTION', tableX + 14, y + tableHeaderHeight / 2 + 0.5, 1.8);
  drawRightTrackedText(
    ctx,
    'AMOUNT',
    tableX + innerWidth - 14,
    y + tableHeaderHeight / 2 + 0.5,
    1.8
  );
  y += tableHeaderHeight;

  // Table Rows
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const rowH = row.rowHeight || 32;

    // Row fill
    ctx.fillStyle = row.bg;
    ctx.fillRect(tableX, y, innerWidth, rowH);

    // Top row divider line
    if (i > 0) {
      ctx.fillStyle = '#D5D0C2';
      ctx.fillRect(tableX, y, innerWidth, 1);
    }

    // Left label lines
    ctx.fillStyle = row.labelColor;
    ctx.font = row.labelFont;
    ctx.textAlign = 'left';
    const lines = row.labelLines || [row.label];
    const lineHeight = 16;
    const blockHeight = lines.length * lineHeight;
    const startLineY = y + (rowH - blockHeight) / 2 + lineHeight / 2;
    for (let li = 0; li < lines.length; li++) {
      ctx.fillText(lines[li], tableX + 14, startLineY + li * lineHeight);
    }

    // Right value
    ctx.fillStyle = row.valueColor;
    ctx.font = row.valueFont;
    ctx.textAlign = 'right';
    ctx.fillText(row.value, tableX + innerWidth - 14, y + rowH / 2 + 0.5);

    y += rowH;
  }

  // Outer table border
  ctx.strokeStyle = '#D5D0C2';
  ctx.lineWidth = 1;
  ctx.strokeRect(tableX + 0.5, tableTopY + 0.5, innerWidth - 1, y - tableTopY - 1);

  // 6. Footer Section
  y += 16;
  ctx.save();
  ctx.globalAlpha = 0.75;
  ctx.fillStyle = '#2C332B';
  ctx.fillRect(padX, y, innerWidth, 1);
  ctx.restore();
  y += 1 + 14;

  ctx.fillStyle = '#2C332B';
  ctx.font = `700 18px ${FONT_SCRIPT}`;
  ctx.textAlign = 'center';
  ctx.fillText('Thank you for your prompt payment.', centerX, y + 8);
  y += 22;

  ctx.font = `400 12px ${FONT_SANS}`;
  ctx.fillText('♥', centerX, y + 5);
  y += 16;

  ctx.font = `500 12px ${FONT_SERIF}`;
  drawCenteredTrackedText(ctx, 'CALIBARA APARTMENT', centerX, y + 6, 3.0);

  // 7. Optional PAID / PARTIAL PAID Watermark Stamp
  if (showPaidWatermark) {
    ctx.save();
    ctx.translate(centerX, totalHeight / 2);
    ctx.rotate((-15 * Math.PI) / 180);
    ctx.globalAlpha = 0.9;

    if (paymentStatus === 'PARTIAL') {
      const boxW = 264;
      const boxH = 84;
      drawRoundedRectPath(ctx, -boxW / 2, -boxH / 2, boxW, boxH, 12);
      ctx.fillStyle = 'rgba(255, 251, 235, 0.9)';
      ctx.fill();
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = 'rgba(180, 83, 9, 0.88)';
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.fillStyle = '#92400E';
      ctx.font = `800 22px ${FONT_SANS}`;
      drawCenteredTrackedText(ctx, 'PARTIAL PAID', 0, -17, 2.0);

      const paidFmt = Number.isInteger(amountPaid)
        ? `₱${amountPaid.toLocaleString('en-US', { maximumFractionDigits: 0 })}`
        : formatCurrency(amountPaid);
      ctx.font = `700 11.5px ${FONT_CURRENCY}`;
      ctx.fillStyle = '#78350F';
      ctx.fillText(`PAID: ${paidFmt}`, 0, 8);

      ctx.font = `700 11px ${FONT_CURRENCY}`;
      ctx.fillStyle = '#9F1239';
      ctx.fillText(`BAL DUE: ${formatWholeCurrency(remainingBalance)}`, 0, 25);
    } else {
      const hasDate = Boolean(bill.paymentProof?.datePaid);
      const hasRef = Boolean(bill.paymentProof?.referenceNo);
      const boxW = 200;
      const boxH = hasDate || hasRef ? 76 : 54;
      drawRoundedRectPath(ctx, -boxW / 2, -boxH / 2, boxW, boxH, 12);
      ctx.fillStyle = 'rgba(236, 253, 245, 0.88)';
      ctx.fill();
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = 'rgba(6, 95, 70, 0.85)';
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.fillStyle = '#065F46';
      ctx.font = `800 32px ${FONT_SANS}`;
      const paidY = hasDate || hasRef ? -12 : 1;
      drawCenteredTrackedText(ctx, 'PAID', 0, paidY, 4.0);

      if (hasDate) {
        ctx.font = `600 11px ${FONT_SANS}`;
        ctx.fillStyle = '#047857';
        ctx.fillText(formatDisplayDate(bill.paymentProof?.datePaid).toUpperCase(), 0, 14);
      }
      if (hasRef) {
        ctx.font = `600 9.5px monospace`;
        ctx.fillStyle = '#064E3B';
        ctx.fillText(`REF: ${bill.paymentProof?.referenceNo}`, 0, hasDate ? 27 : 16);
      }
    }

    ctx.restore();
  }

  // Export clean binary PNG blob
  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob((result) => resolve(result), 'image/png');
  });

  const isValid = await verifyPngBlobIntegrity(blob);
  if (!blob || !isValid) {
    throw new Error('Generated PNG image failed integrity verification.');
  }

  return blob;
}

/**
 * Triggers a clean browser binary download from a PNG Blob using an Object URL,
 * avoiding data-URI truncation and keeping the object URL alive long enough for mobile browsers.
 */
export function downloadPngBlob(blob: Blob, filename: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  // Keep URL alive for 60s so slower mobile/desktop download managers finish reading cleanly
  setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
}
