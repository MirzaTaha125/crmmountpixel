import mongoose from "mongoose";

const employeeSchema = new mongoose.Schema({
  Name: { type: String, required: true },
  Email: { type: String, required: true },
  // `Pass` used to live here: a "portal password" kept in plain text, never
  // used to sign anybody in, and sent to every screen that listed employees.
  // Signing in now goes through the linked user account below. Old values are
  // removed by scripts/dropEmployeePass.js.
  address: { type: String, required: true },
  cnic: { type: String, required: true },
  joiningDate: { type: Date, required: true },
  salary: { type: Number, required: true },
  accountNumber: { type: String, required: true },
  bankName: { type: String, required: true },
  designation: { type: String, required: true },
  // The user account this employee signs in with. Linked, it opens their own
  // portal: payslips, loans, and change requests that an administrator
  // approves. Only an administrator can set it (routes/EmployeeRoutes.js).
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
}, { timestamps: true });

// One employee per user account. Partial, so any number of employees can sit
// unlinked (null) at the same time.
employeeSchema.index(
  { userId: 1 },
  { unique: true, partialFilterExpression: { userId: { $type: 'objectId' } } },
);

const Employee = mongoose.model("Employee", employeeSchema);
export default Employee;
