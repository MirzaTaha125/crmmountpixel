import mongoose from "mongoose";

// Something an employee asked for from their own portal, waiting on an
// administrator. Bank and detail changes carry the new values and are written
// to the employee record only when approved; a special request is free text and
// only ever answered.
export const REQUEST_TYPES = ['bank', 'details', 'special'];

// The employee fields each kind of change may touch. Anything else sent along
// is dropped, so a request can never reach salary, designation or the link.
export const CHANGE_FIELDS = {
  bank: ['bankName', 'accountNumber'],
  details: ['Name', 'address', 'cnic'],
};

const employeeRequestSchema = new mongoose.Schema({
  employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true },
  // Who sent it — the employee's linked user at the time.
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  type: { type: String, enum: REQUEST_TYPES, required: true },

  // bank / details: the values asked for.
  changes: {
    bankName: { type: String, trim: true },
    accountNumber: { type: String, trim: true },
    Name: { type: String, trim: true },
    address: { type: String, trim: true },
    cnic: { type: String, trim: true },
  },
  // What those fields held when the request was approved, so the history
  // shows what was replaced.
  previous: {
    bankName: { type: String },
    accountNumber: { type: String },
    Name: { type: String },
    address: { type: String },
    cnic: { type: String },
  },

  // special: a subject line. Any type: the employee's own explanation.
  subject: { type: String, trim: true, default: '', maxlength: 120 },
  message: { type: String, trim: true, default: '', maxlength: 2000 },

  status: {
    type: String,
    enum: ['pending', 'approved', 'rejected', 'cancelled'],
    default: 'pending',
  },
  decisionNote: { type: String, trim: true, default: '', maxlength: 1000 },
  decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  decidedAt: { type: Date, default: null },
}, { timestamps: true });

employeeRequestSchema.index({ status: 1, createdAt: -1 });
employeeRequestSchema.index({ employee: 1, createdAt: -1 });

const EmployeeRequest = mongoose.model("EmployeeRequest", employeeRequestSchema);
export default EmployeeRequest;
