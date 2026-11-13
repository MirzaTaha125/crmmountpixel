import PDFDocument from 'pdfkit';
import {
  M, CONTENT, RIGHT, FOOTER_TOP,
  INK, INK_2, MUTED, RULE, RULE_SOFT, WASH, BAD, OK, FONT, BOLD,
  topBand, chip, panel, rule, label, stampFooters, money, longDate, shortDate,
} from './pdf/theme.js';
import { HOUSE, houseLogo, houseContact } from './pdf/house.js';

export const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const pkr = (n) => money(n, 'PKR');

// What each slip actually pays out.
//
// `additionalAmount` is held in its own field and added once here. Records
// created before that split have `additionalInBase` unset, and on those the
// stored `salaryAmount` already includes the extra — so it is not added again.
export function payslipFigures(salary) {
  const stored = Number(salary.salaryAmount) || 0;
  const extra = Number(salary.additionalAmount) || 0;
  const base = salary.additionalInBase === false ? stored : stored - extra;
  const loan = Number(salary.loanDeduction) || 0;
  return { base, extra, loan, gross: base + extra, net: base + extra - loan };
}

// A short, stable reference someone can quote when they query a slip.
const slipRef = (salary) => {
  const id = String(salary._id || '').slice(-6).toUpperCase();
  const m = String(salary.month).padStart(2, '0');
  return id ? `PS-${salary.year}${m}-${id}` : `PS-${salary.year}${m}`;
};

// A row of the earnings statement: description left, figure right.
function line(doc, y, text, value, { strong = false, negative = false, note } = {}) {
  doc.font(strong ? BOLD : FONT).fontSize(10).fillColor(strong ? INK : INK_2)
    .text(text, M, y, { width: CONTENT * 0.62, lineBreak: false });
  if (note) {
    doc.font(FONT).fontSize(8).fillColor(MUTED)
      .text(note, M, y + 12, { width: CONTENT * 0.62, lineBreak: false });
  }
  doc.font(strong ? BOLD : FONT).fontSize(10).fillColor(negative ? BAD : INK)
    .text(value, M + CONTENT * 0.62, y, { width: CONTENT * 0.38, align: 'right' });
  return y + (note ? 28 : 18);
}

/** Label over value, for the employee grid. */
function detail(doc, key, value, x, y, width) {
  doc.font(FONT).fontSize(8).fillColor(MUTED)
    .text(String(key).toUpperCase(), x, y, { width, characterSpacing: 0.6, lineBreak: false });
  doc.font(BOLD).fontSize(10).fillColor(INK)
    .text(value == null || value === '' ? '—' : String(value), x, y + 11, { width });
  return y + 11 + doc.heightOfString(String(value || '—'), { width });
}

/**
 * Draws one payslip onto the page the document is currently on.
 *
 * Kept separate from document creation so a whole month can be written into a
 * single file, one slip per page.
 *
 * Everybody on the payroll works for Mount Pixels, so the letterhead is fixed
 * rather than taken from whichever brand a caller passes.
 */
export function drawPayslip(doc, salary) {
  const emp = salary.employee || {};
  const f = payslipFigures(salary);
  const period = `${MONTHS[(Number(salary.month) || 1) - 1]} ${salary.year}`;
  const accent = HOUSE.accent;
  const logo = houseLogo();

  topBand(doc, accent);

  // ── Letterhead ────────────────────────────────────────────────────────────
  const top = M;
  let leftBottom = top;

  if (logo) {
    try {
      doc.image(logo, M, top, { fit: [150, 50] });
      leftBottom = top + 56;
    } catch {
      doc.font(BOLD).fontSize(16).fillColor(accent).text(HOUSE.name.toUpperCase(), M, top);
      leftBottom = top + 22;
    }
  } else {
    doc.font(BOLD).fontSize(16).fillColor(accent).text(HOUSE.name.toUpperCase(), M, top);
    leftBottom = top + 22;
  }

  doc.font(FONT).fontSize(7.5).fillColor(MUTED)
    .text(HOUSE.tagline, M, leftBottom, { width: 260, characterSpacing: 0.9, lineBreak: false });
  leftBottom += 14;

  doc.font(BOLD).fontSize(21).fillColor(INK)
    .text('SALARY SLIP', M, top - 2, { width: CONTENT, align: 'right', characterSpacing: 1.6 });

  doc.font(BOLD).fontSize(11).fillColor(accent)
    .text(period, M, top + 26, { width: CONTENT, align: 'right' });

  doc.font(FONT).fontSize(8.5).fillColor(MUTED)
    .text(`${slipRef(salary)}  ·  issued ${longDate(new Date())}`, M, top + 42, {
      width: CONTENT, align: 'right',
    });

  let y = Math.max(leftBottom, top + 58) + 12;
  rule(doc, y, { color: accent, width: 1.6 });
  y += 22;

  // ── Who it is for, and where the money goes ──────────────────────────────
  const gridH = 92;
  panel(doc, M, y, CONTENT, gridH, { fill: WASH, border: RULE_SOFT });

  const colW = (CONTENT - 60) / 2;
  const colA = M + 20;
  const colB = M + 20 + colW + 20;

  detail(doc, 'Employee', emp.Name || emp.name, colA, y + 16, colW);
  detail(doc, 'Designation', emp.designation, colA, y + 50, colW);
  detail(doc, 'Bank', emp.bankName, colB, y + 16, colW);
  detail(doc, 'Account number', emp.accountNumber, colB, y + 50, colW);

  y += gridH + 20;

  // ── Attendance, as the thing the basic pay is worked out from ────────────
  const present = Number(salary.presentDays) || 0;
  const total = Number(salary.totalWorkingDays) || 0;
  const third = CONTENT / 3;

  label(doc, 'Days present', M, y);
  doc.font(BOLD).fontSize(11).fillColor(present < total && total ? BAD : INK)
    .text(total ? `${present} of ${total}` : '—', M, y + 12, { width: third - 10, lineBreak: false });

  label(doc, 'Monthly salary', M + third, y);
  doc.font(BOLD).fontSize(11).fillColor(INK)
    .text(emp.salary ? pkr(emp.salary) : '—', M + third, y + 12, { width: third - 10, lineBreak: false });

  label(doc, 'Joined', M + third * 2, y);
  doc.font(BOLD).fontSize(11).fillColor(INK)
    .text(emp.joiningDate ? shortDate(emp.joiningDate) : '—', M + third * 2, y + 12, {
      width: third - 10, lineBreak: false,
    });

  y += 40;
  rule(doc, y, { color: RULE_SOFT });
  y += 20;

  // ── What it adds up to ───────────────────────────────────────────────────
  label(doc, 'Earnings', M, y, { color: INK });
  rule(doc, y + 12, { color: RULE });
  y += 26;

  y = line(doc, y, 'Basic pay', pkr(f.base), {
    note: total
      ? `${present} of ${total} days at ${pkr(Math.round((Number(emp.salary) || 0) / (total || 1)))} a day`
      : null,
  });
  if (f.extra) {
    y = line(doc, y, 'Additional payment', pkr(f.extra), { note: salary.additionalAmountReason || null });
  }
  rule(doc, y + 1, { color: RULE });
  y += 10;
  y = line(doc, y, 'Gross pay', pkr(f.gross), { strong: true });

  if (f.loan) {
    y += 12;
    label(doc, 'Deductions', M, y, { color: INK });
    rule(doc, y + 12, { color: RULE });
    y += 26;
    y = line(doc, y, 'Loan repayment', `- ${pkr(f.loan)}`, { negative: true });
    rule(doc, y + 1, { color: RULE });
    y += 10;
    y = line(doc, y, 'Total deductions', `- ${pkr(f.loan)}`, { strong: true, negative: true });
  }

  // ── Net pay ──────────────────────────────────────────────────────────────
  y += 16;
  const barH = 52;
  panel(doc, M, y, CONTENT, barH, { fill: WASH, border: null, accentEdge: accent });

  doc.font(BOLD).fontSize(10).fillColor(INK_2)
    .text('NET PAY', M + 20, y + 15, { width: 200, characterSpacing: 1.2, lineBreak: false });
  doc.font(FONT).fontSize(8).fillColor(MUTED)
    .text(`for ${period}`, M + 20, y + 30, { width: 200, lineBreak: false });
  doc.font(BOLD).fontSize(19).fillColor(f.net > 0 ? OK : INK)
    .text(pkr(f.net), M + CONTENT / 2, y + 17, { width: CONTENT / 2 - 20, align: 'right' });

  y += barH + 18;

  // A payslip is a statement, not a request — one line saying what it is.
  if (y < FOOTER_TOP - 24) {
    doc.font(FONT).fontSize(8.5).fillColor(MUTED)
      .text(
        'Paid by bank transfer to the account above. Please raise anything that looks wrong with accounts within seven days.',
        M, y, { width: CONTENT },
      );
  }
}

export function buildPayslipDocument(salaries) {
  const doc = new PDFDocument({
    size: 'A4',
    margin: M,
    bufferPages: true,     // needed for "page x of y"
    info: {
      Title: salaries.length === 1
        ? `Salary slip — ${salaries[0]?.employee?.Name || 'Employee'}`
        : 'Salary slips',
      Author: HOUSE.name,
      Subject: 'Salary slip',
    },
  });

  salaries.forEach((salary, i) => {
    if (i > 0) doc.addPage();
    drawPayslip(doc, salary);
  });

  if (salaries.length === 0) {
    topBand(doc, HOUSE.accent);
    doc.font(BOLD).fontSize(16).fillColor(HOUSE.accent).text(HOUSE.name.toUpperCase(), M, M);
    doc.font(FONT).fontSize(10).fillColor(MUTED)
      .text('No salaries were found for this period.', M, M + 60, { width: CONTENT });
  }

  stampFooters(doc, {
    left: HOUSE.name,
    note: 'This is a computer-generated document. No signature is required.',
    contact: houseContact(),
  });

  doc.end();
  return doc;
}

export const payslipFileName = (salary) => {
  const emp = salary.employee || {};
  const name = String(emp.Name || emp.name || 'employee').replace(/[^A-Za-z0-9]+/g, '-').toLowerCase();
  return `payslip-${name}-${MONTHS[(Number(salary.month) || 1) - 1]}-${salary.year}.pdf`;
};

