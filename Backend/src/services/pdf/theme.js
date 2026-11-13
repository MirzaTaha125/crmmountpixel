import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

// The house style for every PDF this system produces — payslips, client
// reports, invoices.
//
// Documents people keep are not dashboards. The look is deliberately
// restrained: near-black type, one accent that comes from the brand rather
// than from a palette, hairline rules instead of filled blocks, and real
// whitespace. Colour is reserved for the one or two things that genuinely
// carry meaning, which is what makes a figure stand out when it appears.

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UPLOADS = path.join(__dirname, '..', '..', '..', 'uploads');

export const INK = '#15181d';      // body text
export const INK_2 = '#444c57';    // secondary text
export const MUTED = '#848c99';    // labels, captions
export const RULE = '#dfe3e8';     // hairlines
export const RULE_SOFT = '#eef0f3';
export const WASH = '#f7f8fa';     // the one fill used, for total bars
export const OK = '#0a7a4b';
export const WARN = '#9a5608';
export const BAD = '#b42318';

// A4 at 72dpi, with margins wide enough that a printed page has room to
// breathe and a reader's eye has a line length it can follow.
export const PAGE = { width: 595.28, height: 841.89 };
export const M = 56;                       // page margin
export const CONTENT = PAGE.width - M * 2; // 483.28
export const RIGHT = PAGE.width - M;
export const FOOTER_TOP = PAGE.height - 58;

export const FONT = 'Helvetica';
export const BOLD = 'Helvetica-Bold';

export const money = (n, currency = 'USD') => {
  const value = Math.abs(Number(n) || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  });
  const sign = Number(n) < 0 ? '-' : '';
  return `${sign}${currency} ${value}`;
};

export const plain = (n) => Math.round(Number(n) || 0).toLocaleString('en-US');

export const longDate = (d) => (d
  ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
  : '—');

export const shortDate = (d) => (d
  ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
  : '—');

// Brand logos are stored as "/uploads/brands/<file>". Resolved against the
// uploads directory and checked, because a missing file would otherwise throw
// in the middle of a half-written document.
export function logoPath(logo) {
  if (!logo) return null;
  const name = path.basename(String(logo));
  const full = path.join(UPLOADS, 'brands', name);
  try {
    return fs.existsSync(full) ? full : null;
  } catch {
    return null;
  }
}

/** A hairline across the content width, or any span given. */
export function rule(doc, y, { from = M, to = RIGHT, color = RULE, width = 0.7 } = {}) {
  doc.save().moveTo(from, y).lineTo(to, y).lineWidth(width).strokeColor(color).stroke().restore();
}

/** Small, letter-spaced, upper-case label — the quiet voice of the document. */
export function label(doc, text, x, y, { width, align = 'left', color = MUTED } = {}) {
  doc.save()
    .font(BOLD).fontSize(7).fillColor(color)
    .text(String(text).toUpperCase(), x, y, { width, align, characterSpacing: 0.8 })
    .restore();
  return y + 11;
}

/**
 * The masthead: brand (logo or name) on the left, document type and reference
 * on the right, closed by a rule. Returns the y to carry on from.
 */
export function masthead(doc, { brandName, brandLogo, docType, reference, dateLine, accent = INK }) {
  const top = M;
  const file = logoPath(brandLogo);

  // Every document in the house style opens with the same band of colour, so
  // a report and an invoice read as having come from one place.
  topBand(doc, accent);

  if (file) {
    try {
      doc.image(file, M, top - 4, { fit: [132, 34] });
    } catch {
      doc.font(BOLD).fontSize(13).fillColor(INK).text(brandName || 'MinuteSheet', M, top);
    }
  } else {
    doc.font(BOLD).fontSize(13).fillColor(INK).text(brandName || 'MinuteSheet', M, top);
  }

  doc.font(BOLD).fontSize(17).fillColor(INK)
    .text(String(docType).toUpperCase(), M, top, { width: CONTENT, align: 'right', characterSpacing: 1.2 });

  let y = top + 24;
  if (reference) {
    doc.font(FONT).fontSize(9).fillColor(INK_2)
      .text(reference, M, y, { width: CONTENT, align: 'right' });
    y += 13;
  }
  if (dateLine) {
    doc.font(FONT).fontSize(8.5).fillColor(MUTED)
      .text(dateLine, M, y, { width: CONTENT, align: 'right' });
    y += 13;
  }

  const ruleY = Math.max(y + 8, top + 48);
  rule(doc, ruleY, { color: accent, width: 1.6 });
  return ruleY + 26;
}

/** A section heading: label, hairline, and the y beneath it. */
export function section(doc, title, y, { accent = RULE } = {}) {
  label(doc, title, M, y, { color: INK });
  rule(doc, y + 12, { color: accent });
  return y + 26;
}

/**
 * A label-over-value pair. Used in grids of two or three across, which reads
 * better on paper than a long list of "Label: value" lines.
 */
export function field(doc, text, value, x, y, width, { mono = false } = {}) {
  label(doc, text, x, y, { width });
  doc.font(mono ? 'Courier' : FONT).fontSize(10).fillColor(INK)
    .text(value == null || value === '' ? '—' : String(value), x, y + 11, { width });
  return y + 11 + doc.heightOfString(String(value || '—'), { width }) + 10;
}

/**
 * A table.
 *
 * columns: [{ header, width, align?, render?(row) }]
 * Rules between rows, nothing filled — a printed table does not need stripes
 * to be readable, and they are the first thing that makes a document look
 * generated rather than designed.
 *
 * Returns the y below the last row. Pages break on their own when needed.
 */
export function table(doc, { columns, rows, y, onNewPage, empty = 'Nothing recorded.' }) {
  const total = columns.reduce((s, c) => s + c.width, 0);
  const scale = CONTENT / total;
  const cols = columns.map((c) => ({ ...c, w: c.width * scale }));

  const drawHead = (atY) => {
    let x = M;
    for (const c of cols) {
      label(doc, c.header, x, atY, { width: c.w - 10, align: c.align || 'left' });
      x += c.w;
    }
    rule(doc, atY + 12, { color: RULE });
    return atY + 20;
  };

  if (!rows.length) {
    let cursor = drawHead(y);
    doc.font(FONT).fontSize(9.5).fillColor(MUTED).text(empty, M, cursor + 2, { width: CONTENT });
    return cursor + 20;
  }

  let cursor = drawHead(y);

  for (const row of rows) {
    const cells = cols.map((c) => (c.render ? c.render(row) : row[c.key]));
    const heights = cols.map((c, i) => doc
      .font(FONT).fontSize(9.5)
      .heightOfString(String(cells[i] ?? '—'), { width: c.w - 10 }));
    const rowHeight = Math.max(...heights, 12) + 11;

    // Break before drawing, so a row is never split across two pages.
    if (cursor + rowHeight > FOOTER_TOP - 14) {
      doc.addPage();
      cursor = onNewPage ? onNewPage(doc) : M;
      cursor = drawHead(cursor);
    }

    let x = M;
    cols.forEach((c, i) => {
      doc.font(c.strong ? BOLD : FONT).fontSize(9.5).fillColor(c.muted ? MUTED : INK)
        .text(String(cells[i] ?? '—'), x, cursor, { width: c.w - 10, align: c.align || 'left' });
      x += c.w;
    });

    cursor += rowHeight;
    rule(doc, cursor - 5, { color: RULE_SOFT });
  }

  return cursor + 6;
}

/**
 * A band of colour along the very top edge of the page.
 *
 * The one thing a document is judged on before it is read is whether it looks
 * made on purpose. A band bled to the paper's edge does that in five points.
 */
export function topBand(doc, color = INK, height = 5) {
  doc.save().rect(0, 0, PAGE.width, height).fillColor(color).fill().restore();
}

/**
 * A rounded pill. Used for a document's status, where a word in a shape reads
 * from across a desk and a word on its own does not.
 *
 * `x` is the left edge, or the right edge when align is 'right'.
 */
export function chip(doc, text, x, y, {
  fill = WASH, color = INK_2, height = 18, align = 'left',
} = {}) {
  const content = String(text).toUpperCase();
  doc.font(BOLD).fontSize(7.5);
  const width = doc.widthOfString(content, { characterSpacing: 1 }) + 20;
  const left = align === 'right' ? x - width : x;

  doc.save().roundedRect(left, y, width, height, height / 2).fillColor(fill).fill().restore();
  doc.fillColor(color)
    .text(content, left + 10, y + 5.5, { characterSpacing: 1, lineBreak: false });

  return { width, height, left };
}

/** A box: tinted, outlined, or both. Returns the y below it. */
export function panel(doc, x, y, width, height, {
  fill = null, border = RULE, radius = 4, accentEdge = null,
} = {}) {
  doc.save().roundedRect(x, y, width, height, radius);
  if (fill) doc.fillColor(fill).fill();
  if (border) {
    doc.roundedRect(x, y, width, height, radius).lineWidth(0.7).strokeColor(border).stroke();
  }
  doc.restore();

  // A coloured edge down the left: the cheapest way to tie a box to the brand.
  if (accentEdge) {
    doc.save().rect(x, y + radius, 2.5, height - radius * 2).fillColor(accentEdge).fill().restore();
  }
  return y + height;
}

/** A label and its figure on one line, for stacks of totals. */
export function totalRow(doc, y, text, value, {
  x = M, width = CONTENT, strong = false, color = INK, size = 9.5,
} = {}) {
  doc.font(strong ? BOLD : FONT).fontSize(size).fillColor(strong ? INK : INK_2)
    .text(text, x, y, { width: width * 0.55, lineBreak: false });
  doc.font(BOLD).fontSize(size).fillColor(color)
    .text(value, x + width * 0.55, y, { width: width * 0.45, align: 'right', lineBreak: false });
  return y + size + 7;
}

/**
 * A word across the page at an angle, faint enough to read through.
 * Drawn first, so everything else sits on top of it.
 */
export function watermark(doc, text, { color = OK, opacity = 0.07 } = {}) {
  const content = String(text).toUpperCase();
  const middle = PAGE.height / 2;

  doc.save();
  doc.rotate(-24, { origin: [PAGE.width / 2, middle] });

  // Sized to the page rather than fixed, so a long word (CANCELLED) is set
  // smaller instead of running off the paper.
  doc.font(BOLD).fontSize(100);
  let size = 100;
  while (size > 36 && doc.widthOfString(content, { characterSpacing: 4 }) > PAGE.width - 80) {
    size -= 4;
    doc.fontSize(size);
  }

  doc.fillColor(color).fillOpacity(opacity)
    .text(content, 0, middle - size * 0.62, {
      width: PAGE.width, align: 'center', characterSpacing: 4, lineBreak: false,
    });
  doc.restore();
}

/** The one filled element in the house style: a figure that matters. */
export function totalBar(doc, y, text, value, { height = 38, accent = INK } = {}) {
  doc.save().rect(M, y, CONTENT, height).fillColor(WASH).fill().restore();
  doc.save().rect(M, y, 2.5, height).fillColor(accent).fill().restore();

  doc.font(BOLD).fontSize(10).fillColor(INK_2)
    .text(text, M + 16, y + height / 2 - 6, { width: CONTENT / 2 });
  doc.font(BOLD).fontSize(14).fillColor(INK)
    .text(value, M + CONTENT / 2, y + height / 2 - 8, { width: CONTENT / 2 - 16, align: 'right' });

  return y + height + 20;
}

/**
 * Page numbers and the standing note, written onto every buffered page at the
 * end — "page 1 of 4" cannot be known until the last page exists.
 *
 * Documents must be created with `bufferPages: true` for this to work.
 */
export function stampFooters(doc, {
  note = 'This is a computer-generated document. No signature is required.',
  left = '',
  contact = [],
} = {}) {
  const range = doc.bufferedPageRange();
  // Contact details push the footer up so they are not crowded against the note.
  const top = contact.length ? FOOTER_TOP - 14 * contact.length : FOOTER_TOP;

  for (let i = range.start; i < range.start + range.count; i += 1) {
    doc.switchToPage(i);

    // The footer sits below the text margin on purpose. pdfkit treats writing
    // past that margin as "the page is full" and starts another one — which
    // silently turned every one-page payslip into four. Dropping the bottom
    // margin for the moment of writing stops it paginating.
    const bottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;

    rule(doc, top, { color: RULE_SOFT });
    doc.font(FONT).fontSize(7.5).fillColor(MUTED);
    if (left) doc.text(left, M, top + 10, { width: CONTENT / 2, lineBreak: false });
    doc.text(`Page ${i - range.start + 1} of ${range.count}`, M + CONTENT / 2, top + 10, {
      width: CONTENT / 2, align: 'right', lineBreak: false,
    });

    let line = top + 24;
    for (const text of contact) {
      doc.text(text, M, line, { width: CONTENT, align: 'center', lineBreak: false });
      line += 11;
    }
    doc.text(note, M, line + (contact.length ? 3 : 0), {
      width: CONTENT, align: 'center', lineBreak: false,
    });

    doc.page.margins.bottom = bottom;
  }
}

/** Keeps `need` points of room, starting a page when there isn't any. */
export function room(doc, y, need, onNewPage) {
  if (y + need <= FOOTER_TOP - 14) return y;
  doc.addPage();
  return onNewPage ? onNewPage(doc) : M;
}
