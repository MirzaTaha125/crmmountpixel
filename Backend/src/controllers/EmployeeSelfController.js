import Employee from "../model/Employee.js";
import Salary from "../model/Salary.js";
import Loan from "../model/Loan.js";
import EmployeeRequest, { CHANGE_FIELDS } from "../model/EmployeeRequest.js";
import { buildPayslipDocument, payslipFileName } from "../services/payslipPdf.js";
import { logRecordChange } from '../services/activityLogService.js';

// The employee's own portal. Every query here is scoped to the employee record
// linked to the signed-in user — never to an id from the request — so nobody
// can read a colleague's pay by changing a URL.
//
// Deliberately narrow: what was asked for is their own payslips, loans and
// monthly salary. CNIC, address and bank details are not returned; changing
// them goes through a request an administrator approves.

const myEmployee = (req) => Employee.findOne({ userId: req.user._id });

const notLinked = (res) => res.status(404).json({
  message: 'Your login is not linked to an employee record. Ask an administrator to link it.',
});

// GET /api/me/employee — null (not 404) when unlinked, because the app asks on
// every load to decide whether to show the portal at all.
export async function getMyEmployee(req, res) {
  try {
    const emp = await myEmployee(req).select('Name designation joiningDate salary').lean();
    res.json({ employee: emp || null });
  } catch (error) {
    res.status(500).json({ message: 'Error loading your employee record', error: error.message });
  }
}

// GET /api/me/salaries
export async function getMySalaries(req, res) {
  try {
    const emp = await myEmployee(req);
    if (!emp) return notLinked(res);
    const salaries = await Salary.find({ employee: emp._id })
      .select('-expenseId -loanDeductions')
      .sort({ year: -1, month: -1 })
      .lean();
    res.json({ salaries });
  } catch (error) {
    res.status(500).json({ message: 'Error loading your salaries', error: error.message });
  }
}

// GET /api/me/salaries/:id/payslip
export async function getMyPayslip(req, res) {
  try {
    const emp = await myEmployee(req);
    if (!emp) return notLinked(res);
    // Matched on both ids: a slip that is not theirs looks exactly like one
    // that does not exist.
    const salary = await Salary.findOne({ _id: req.params.id, employee: emp._id }).populate('employee');
    if (!salary) return res.status(404).json({ message: 'Payslip not found' });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${payslipFileName(salary)}"`);
    buildPayslipDocument([salary]).pipe(res);
  } catch (error) {
    res.status(500).json({ message: 'Error building your payslip', error: error.message });
  }
}

// GET /api/me/loans
export async function getMyLoans(req, res) {
  try {
    const emp = await myEmployee(req);
    if (!emp) return notLinked(res);
    const loans = await Loan.find({ employee: emp._id }).sort({ createdAt: -1 });
    res.json({
      loans: loans.map((l) => ({
        _id: l._id,
        principal: l.principal,
        installments: l.installments,
        installmentAmount: l.installmentAmount,
        startMonth: l.startMonth,
        startYear: l.startYear,
        reason: l.reason,
        status: l.status,
        // The loan plus any balance corrections an administrator made.
        totalOwed: l.totalOwed,
        paidAmount: l.paidAmount,
        remainingAmount: l.remainingAmount,
        createdAt: l.createdAt,
        repayments: (l.repayments || []).map((r) => ({ amount: r.amount, month: r.month, year: r.year })),
      })),
    });
  } catch (error) {
    res.status(500).json({ message: 'Error loading your loans', error: error.message });
  }
}

// GET /api/me/requests
export async function getMyRequests(req, res) {
  try {
    const emp = await myEmployee(req);
    if (!emp) return notLinked(res);
    const requests = await EmployeeRequest.find({ employee: emp._id })
      .select('-previous -user')
      .sort({ createdAt: -1 })
      .lean();
    res.json({ requests });
  } catch (error) {
    res.status(500).json({ message: 'Error loading your requests', error: error.message });
  }
}

const clean = (v, max = 200) => String(v ?? '').trim().slice(0, max);

// POST /api/me/requests
//   { type: 'bank',    changes: { bankName, accountNumber }, message? }
//   { type: 'details', changes: { Name?, address?, cnic? },  message? }
//   { type: 'special', subject, message }
export async function createMyRequest(req, res) {
  try {
    const emp = await myEmployee(req);
    if (!emp) return notLinked(res);

    const { type } = req.body || {};
    const doc = { employee: emp._id, user: req.user._id, type, message: clean(req.body?.message, 2000) };

    if (type === 'bank' || type === 'details') {
      const changes = {};
      for (const k of CHANGE_FIELDS[type]) {
        const v = clean(req.body?.changes?.[k]);
        if (v) changes[k] = v;
      }
      if (type === 'bank' && (!changes.bankName || !changes.accountNumber)) {
        return res.status(400).json({ message: 'Enter both the bank name and the account number.' });
      }
      if (type === 'details' && Object.keys(changes).length === 0) {
        return res.status(400).json({ message: 'Enter at least one detail to change.' });
      }
      // One open request of each kind: a second one would only race the first.
      const open = await EmployeeRequest.findOne({ employee: emp._id, type, status: 'pending' });
      if (open) {
        return res.status(409).json({
          message: 'You already have a request like this waiting. Cancel it first to send a new one.',
        });
      }
      doc.changes = changes;
    } else if (type === 'special') {
      doc.subject = clean(req.body?.subject, 120);
      if (!doc.subject || !doc.message) {
        return res.status(400).json({ message: 'Give your request a subject and say what you need.' });
      }
    } else {
      return res.status(400).json({ message: 'Unknown request type.' });
    }

    const request = await EmployeeRequest.create(doc);
    await logRecordChange({
      req, verb: 'created', entityType: 'EmployeeRequest', module: 'Employees', doc: request,
      extra: { employee: emp.Name, type },
    });
    res.status(201).json({ message: 'Request sent', request });
  } catch (error) {
    res.status(500).json({ message: 'Error sending your request', error: error.message });
  }
}

// POST /api/me/requests/:id/cancel — only their own, only while pending.
export async function cancelMyRequest(req, res) {
  try {
    const emp = await myEmployee(req);
    if (!emp) return notLinked(res);
    const request = await EmployeeRequest.findOneAndUpdate(
      { _id: req.params.id, employee: emp._id, status: 'pending' },
      { status: 'cancelled', decidedAt: new Date() },
      { new: true },
    );
    if (!request) return res.status(404).json({ message: 'That request is not waiting any more.' });
    await logRecordChange({ req, verb: 'updated', entityType: 'EmployeeRequest', module: 'Employees', doc: request, extra: { cancelled: true } });
    res.json({ message: 'Request cancelled', request });
  } catch (error) {
    res.status(500).json({ message: 'Error cancelling the request', error: error.message });
  }
}
