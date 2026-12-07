import Employee from "../model/Employee.js";
import EmployeeRequest, { CHANGE_FIELDS } from "../model/EmployeeRequest.js";
import { logRecordChange } from '../services/activityLogService.js';

// The administrator's side of employee requests. Mounted behind adminOnly.

const EMPLOYEE_FIELDS = 'Name Email designation bankName accountNumber address cnic';

// GET /api/employee-requests?status=pending|approved|rejected|cancelled
export async function getEmployeeRequests(req, res) {
  try {
    const filter = {};
    if (req.query.status) filter.status = req.query.status;
    const requests = await EmployeeRequest.find(filter)
      .populate('employee', EMPLOYEE_FIELDS)
      .populate('decidedBy', 'First_Name Last_Name')
      .sort({ createdAt: -1 })
      .limit(500)
      .lean();
    res.json({ requests });
  } catch (error) {
    res.status(500).json({ message: 'Error loading requests', error: error.message });
  }
}

// GET /api/employee-requests/count — for the sidebar badge.
export async function countPendingRequests(req, res) {
  try {
    res.json({ pending: await EmployeeRequest.countDocuments({ status: 'pending' }) });
  } catch (error) {
    res.status(500).json({ message: 'Error counting requests', error: error.message });
  }
}

const note = (req) => String(req.body?.note ?? '').trim().slice(0, 1000);

// POST /api/employee-requests/:id/approve  { note? }
//
// A bank or details change is written to the employee record here, and the
// values it replaced are kept on the request.
export async function approveEmployeeRequest(req, res) {
  try {
    const request = await EmployeeRequest.findById(req.params.id);
    if (!request) return res.status(404).json({ message: 'Request not found' });
    if (request.status !== 'pending') {
      return res.status(409).json({ message: `This request was already ${request.status}.` });
    }

    if (CHANGE_FIELDS[request.type]) {
      const employee = await Employee.findById(request.employee);
      if (!employee) return res.status(404).json({ message: 'The employee on this request no longer exists.' });
      const previous = {};
      for (const k of CHANGE_FIELDS[request.type]) {
        const v = request.changes?.[k];
        if (v) {
          previous[k] = employee[k];
          employee[k] = v;
        }
      }
      await employee.save();
      request.previous = previous;
      await logRecordChange({
        req, verb: 'updated', entityType: 'Employee', module: 'Employees', doc: employee,
        extra: { fromRequest: String(request._id), type: request.type },
      });
    }

    request.status = 'approved';
    request.decisionNote = note(req);
    request.decidedBy = req.user._id;
    request.decidedAt = new Date();
    await request.save();
    await logRecordChange({ req, verb: 'updated', entityType: 'EmployeeRequest', module: 'Employees', doc: request, extra: { decision: 'approved' } });
    res.json({ message: 'Request approved', request });
  } catch (error) {
    res.status(500).json({ message: 'Error approving the request', error: error.message });
  }
}

// POST /api/employee-requests/:id/reject  { note? }
export async function rejectEmployeeRequest(req, res) {
  try {
    const request = await EmployeeRequest.findOneAndUpdate(
      { _id: req.params.id, status: 'pending' },
      { status: 'rejected', decisionNote: note(req), decidedBy: req.user._id, decidedAt: new Date() },
      { new: true },
    );
    if (!request) return res.status(409).json({ message: 'This request is not waiting any more.' });
    await logRecordChange({ req, verb: 'updated', entityType: 'EmployeeRequest', module: 'Employees', doc: request, extra: { decision: 'rejected' } });
    res.json({ message: 'Request rejected', request });
  } catch (error) {
    res.status(500).json({ message: 'Error rejecting the request', error: error.message });
  }
}
