import PDFDocument from 'pdfkit';
import {
  M, CONTENT, RIGHT, PAGE, FOOTER_TOP,
  INK, INK_2, MUTED, RULE, RULE_SOFT, WASH, OK, BAD, WARN, FONT, BOLD,
  topBand, chip, panel, rule, label, totalRow, watermark, stampFooters,
  logoPath, money, longDate,
} from './pdf/theme.js';

/**
 * One invoice as a document the client can keep.
 *
 * Takes the invoice's own brand snapshot rather than the live brand, so an
 * invoice reprinted a year later still carries the details it was issued
 * under — a brand that has since changed its logo or its bank must not
 * rewrite what was already sent.
 */
export function buildInvoiceDocument(invoice) {
  const brand = invoice.brandSnapshot || {};
  const accent = brand.mainColor || INK;
  const paid = invoice.status === 'Paid';
  const cancelled = invoice.status === 'Cancelled' || invoice.status === 'Refunded';
  const overdue = !paid && !cancelled && invoice.dueDate && new Date(invoice.dueDate) < new Date();
  const account = invoice.manualPaymentAccountSnapshot;
  const amount = Number(invoice.amount) || 0;

  const doc = new PDFDocument({
    size: 'A4',
    margin: M,
    bufferPages: true,
    info: {
      Title: `Invoice ${invoice.invoiceNumber || ''}`.trim(),
      Author: brand.name || 'MinuteSheet',
      Subject: 'Invoice',
    },
  });

  // Drawn first so the rest of the document sits over it.
  if (paid) watermark(doc, 'Paid', { color: OK });
  else if (cancelled) watermark(doc, invoice.status, { color: BAD, opacity: 0.05 });

  topBand(doc, accent);

  // ── Masthead ──────────────────────────────────────────────────────────────
  const top = M;
  const file = logoPath(brand.logo);
  let leftBottom = top;

  if (file) {
    try {
      doc.image(file, M, top, { fit: [150, 50], align: 'left', valign: 'top' });
      leftBottom = top + 58;
    } catch {
      doc.font(BOLD).fontSize(15).fillColor(INK).text(brand.name || 'MinuteSheet', M, top);
      leftBottom = top + 20;
    }
  } else {
    doc.font(BOLD).fontSize(15).fillColor(INK).text(brand.name || 'MinuteSheet', M, top);
    leftBottom = top + 20;
  }

  // The brand's own details, small, under its name — an invoice is also a
  // letter, and a letter says who sent it.
  const fromLines = [
    brand.email,
    brand.phone,
    (brand.officialWebsites || [])[0],
  ].filter(Boolean);

  if (fromLines.length) {
    doc.font(FONT).fontSize(8.5).fillColor(MUTED);
    let cursor = leftBottom;
    for (const line of fromLines) {
      doc.text(line, M, cursor, { width: 240, lineBreak: false });
      cursor += 11.5;
    }
    leftBottom = cursor;
  }

  // Right: what this document is, and which one.
  doc.font(BOLD).fontSize(26).fillColor(INK)
    .text('INVOICE', M, top - 4, { width: CONTENT, align: 'right', characterSpacing: 2 });

  let rightBottom = top + 28;
  if (invoice.invoiceNumber) {
    doc.font(BOLD).fontSize(10.5).fillColor(accent)
      .text(invoice.invoiceNumber, M, rightBottom, { width: CONTENT, align: 'right' });
    rightBottom += 17;
  }

  const status = paid ? { text: 'Paid', fill: '#e7f4ee', color: OK }
    : overdue ? { text: 'Overdue', fill: '#fdeceb', color: BAD }
      : cancelled ? { text: invoice.status, fill: WASH, color: INK_2 }
        : { text: 'Payment due', fill: '#fdf3e6', color: WARN };
  chip(doc, status.text, RIGHT, rightBottom, { fill: status.fill, color: status.color, align: 'right' });
  rightBottom += 26;

  let y = Math.max(leftBottom, rightBottom) + 10;
  rule(doc, y, { color: accent, width: 1.6 });
  y += 24;

  // ── Who, when, and how much ──────────────────────────────────────────────
  // The figure a payer is looking for goes top right, in a box, in the brand's
  // colour. Everything else on the page is in service of it.
  const boxW = 196;
  const boxX = RIGHT - boxW;
  const boxTop = y;

  label(doc, 'Billed to', M, y);
  doc.font(BOLD).fontSize(13).fillColor(INK)
    .text(invoice.clientName || '—', M, y + 13, { width: CONTENT - boxW - 24 });
  let toCursor = y + 13 + doc.heightOfString(invoice.clientName || '—', { width: CONTENT - boxW - 24 }) + 3;

  doc.font(FONT).fontSize(9.5).fillColor(INK_2);
  for (const line of [invoice.clientEmail].filter(Boolean)) {
    doc.text(line, M, toCursor, { width: CONTENT - boxW - 24 });
    toCursor += 13;
  }

  const rows = [
    ['Issue date', longDate(invoice.issuedDate || invoice.createdAt)],
    invoice.dueDate ? ['Due date', longDate(invoice.dueDate)] : null,
  ].filter(Boolean);

  const boxH = 30 + rows.length * 16 + 40;
  panel(doc, boxX, boxTop, boxW, boxH, { fill: WASH, border: RULE_SOFT });

  let boxCursor = boxTop + 14;
  for (const [key, value] of rows) {
    doc.font(FONT).fontSize(8.5).fillColor(MUTED)
      .text(key, boxX + 14, boxCursor, { width: 80, lineBreak: false });
    doc.font(FONT).fontSize(8.5).fillColor(INK)
      .text(value, boxX + 90, boxCursor, { width: boxW - 104, align: 'right', lineBreak: false });
    boxCursor += 16;
  }

  rule(doc, boxCursor + 4, { from: boxX + 14, to: boxX + boxW - 14, color: RULE });
  boxCursor += 14;

  doc.font(BOLD).fontSize(7.5).fillColor(MUTED)
    .text(paid ? 'AMOUNT PAID' : 'AMOUNT DUE', boxX + 14, boxCursor, {
      width: boxW - 28, characterSpacing: 0.8, lineBreak: false,
    });
  doc.font(BOLD).fontSize(17).fillColor(paid ? OK : accent)
    .text(money(amount), boxX + 14, boxCursor + 12, { width: boxW - 28, lineBreak: false });

  y = Math.max(toCursor, boxTop + boxH) + 26;

  // ── What is being charged ────────────────────────────────────────────────
  const AMOUNT_W = 120;
  label(doc, 'Description', M, y);
  label(doc, 'Amount', RIGHT - AMOUNT_W, y, { width: AMOUNT_W, align: 'right' });
  y += 13;
  rule(doc, y, { color: INK_2, width: 0.9 });
  y += 14;

  const descW = CONTENT - AMOUNT_W - 24;
  doc.font(BOLD).fontSize(11).fillColor(INK)
    .text(invoice.title || 'Services', M, y, { width: descW });
  let itemBottom = y + doc.heightOfString(invoice.title || 'Services', { width: descW });

  if (invoice.description) {
    doc.font(FONT).fontSize(9.5).fillColor(INK_2)
      .text(invoice.description, M, itemBottom + 4, { width: descW, lineGap: 1.5 });
    itemBottom += 4 + doc.heightOfString(invoice.description, { width: descW, lineGap: 1.5 });
  }

  doc.font(FONT).fontSize(11).fillColor(INK)
    .text(money(amount), RIGHT - AMOUNT_W, y, { width: AMOUNT_W, align: 'right' });

  y = Math.max(itemBottom, y + 16) + 14;
  rule(doc, y, { color: RULE_SOFT });
  y += 16;

  // ── Totals, right-aligned, balance last ──────────────────────────────────
  const sumW = 236;
  const sumX = RIGHT - sumW;
  let sumY = y;

  sumY = totalRow(doc, sumY, 'Subtotal', money(amount), { x: sumX, width: sumW });
  sumY = totalRow(doc, sumY, 'Paid to date', money(paid ? amount : 0), { x: sumX, width: sumW });
  sumY += 2;

  const barH = 36;
  panel(doc, sumX, sumY, sumW, barH, { fill: WASH, border: null, accentEdge: accent });
  doc.font(BOLD).fontSize(9.5).fillColor(INK_2)
    .text(paid ? 'Balance' : 'Balance due', sumX + 14, sumY + 13, { width: 100, lineBreak: false });
  doc.font(BOLD).fontSize(14).fillColor(paid ? OK : INK)
    .text(money(paid ? 0 : amount), sumX + 110, sumY + 10, {
      width: sumW - 124, align: 'right', lineBreak: false,
    });

  y = sumY + barH + 26;

  // ── How to pay ───────────────────────────────────────────────────────────
  if (paid) {
    doc.font(BOLD).fontSize(10).fillColor(OK)
      .text(
        `Paid in full${invoice.paidAt ? ` on ${longDate(invoice.paidAt)}` : ''} — thank you.`,
        M, y, { width: CONTENT },
      );
    y += 26;
  } else if (account && (account.details || account.method)) {
    const heading = [account.method, account.label].filter(Boolean).join(' — ');
    const details = account.details || '';
    const quote = invoice.invoiceNumber
      ? `Please quote ${invoice.invoiceNumber} with your payment so it can be matched up.`
      : '';

    doc.font(FONT).fontSize(9.5);
    const detailsH = details ? doc.heightOfString(details, { width: CONTENT - 56, lineGap: 2 }) : 0;
    const panelH = 44 + detailsH + (quote ? 26 : 0);

    panel(doc, M, y, CONTENT, panelH, { fill: null, border: RULE, accentEdge: accent });

    label(doc, 'How to pay', M + 20, y + 16);
    if (heading) {
      doc.font(BOLD).fontSize(10.5).fillColor(INK)
        .text(heading, M + 20, y + 28, { width: CONTENT - 40 });
    }
    if (details) {
      doc.font(FONT).fontSize(9.5).fillColor(INK_2)
        .text(details, M + 20, y + 46, { width: CONTENT - 56, lineGap: 2 });
    }
    if (quote) {
      rule(doc, y + 52 + detailsH, { from: M + 20, to: RIGHT - 20, color: RULE_SOFT });
      doc.font(FONT).fontSize(8.5).fillColor(MUTED)
        .text(quote, M + 20, y + 61 + detailsH, { width: CONTENT - 40 });
    }
    y += panelH + 22;
  } else if (!cancelled && invoice.provider !== 'manual') {
    // PayPal and Stripe invoices are paid from a link, not from this sheet.
    label(doc, 'How to pay', M, y);
    doc.font(FONT).fontSize(9.5).fillColor(INK_2)
      .text(
        `This invoice is payable through ${invoice.provider === 'stripe' ? 'Stripe' : 'PayPal'}. `
        + 'Use the payment link that came with it.',
        M, y + 14, { width: CONTENT },
      );
    y += 44;
  }

  // ── A closing line, directly under what it closes ────────────────────────
  // A paid invoice has already said thank you in green above; saying it twice
  // is how a document starts sounding automated.
  if (!cancelled && !paid && y < FOOTER_TOP - 30) {
    doc.font(FONT).fontSize(9).fillColor(MUTED)
      .text(
        'Thank you for your business. Please get in touch if anything on this invoice needs explaining.',
        M, y, { width: CONTENT },
      );
  }

  // The brand's details sit at the foot of every page, the way they would on
  // headed paper — which is also what keeps a short invoice from trailing off
  // into empty space.
  const contact = [
    [
      (brand.officialWebsites || [])[0],
      brand.phone,
      brand.email,
    ].filter(Boolean).join('   ·   '),
  ].filter(Boolean);

  stampFooters(doc, {
    left: [brand.name, invoice.invoiceNumber].filter(Boolean).join('  ·  '),
    note: 'This is a computer-generated document. No signature is required.',
    contact,
  });

  doc.end();
  return doc;
}

export const invoiceFileName = (invoice) => {
  const ref = String(invoice.invoiceNumber || invoice._id || 'invoice')
    .replace(/[^A-Za-z0-9]+/g, '-').toLowerCase();
  return `invoice-${ref}.pdf`;
};

export { field } from './pdf/theme.js';
