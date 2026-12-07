import bcrypt from "bcryptjs";
import Employee from "../model/Employee.js";
import User from "../model/User.js";
import Client from "../model/Client.js";
import { logRecordChange, logUserAction } from '../services/activityLogService.js';

// The fields the employee form owns. Anything else in the body is dropped:
// before this, the whole request body went straight into the record, so the
// login link (userId) — and the old plain-text `Pass` — could be written by
// anyone allowed to edit employees. The link is set only by the admin-only
// account endpoints below.
const EDITABLE = [
  'Name', 'Email', 'address', 'cnic', 'joiningDate', 'salary',
  'accountNumber', 'bankName', 'designation',
];
const pickEditable = (body = {}) => Object.fromEntries(
  EDITABLE.filter((k) => body[k] !== undefined).map((k) => [k, body[k]]),
);

// What the employee screens show about the linked login.
const USER_FIELDS = 'First_Name Last_Name Email Role isAffiliate';
// `-Pass` until scripts/dropEmployeePass.js has been run: Mongoose hands back
// fields it no longer has in the schema if they are still in the document.
const HIDDEN = '-Pass';

const populated = (id) => Employee.findById(id).select(HIDDEN).populate('userId', USER_FIELDS);

class AccountError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

// ─── Login accounts ─────────────────────────────────────────────────────────
//
// An employee can be given a login in two ways: a fresh user made from their
// own record, or an existing user (someone who already signs in) tied to it.
// Both are checked fully before anything is written, so a failure never leaves
// half a link behind.

async function checkLinkable(userId, employeeId) {
  const user = await User.findById(userId).select(USER_FIELDS);
  if (!user) throw new AccountError('That user no longer exists.', 404);
  if (user.isAffiliate) throw new AccountError('Affiliated accounts are not staff and cannot be linked to an employee.');
  const taken = await Employee.findOne({ userId, _id: { $ne: employeeId } }).select('Name');
  if (taken) throw new AccountError(`That user is already linked to ${taken.Name}.`, 409);
  return user;
}

async function checkNewLogin({ email, password }) {
  const clean = String(email || '').trim().toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(clean)) throw new AccountError('Enter a valid email for the login.');
  if (!password || String(password).length < 8) throw new AccountError('The password must be at least 8 characters.');
  if (await User.findOne({ Email: clean })) {
    throw new AccountError('A user with this email already exists — link that user instead.', 409);
  }
  // Sign-in tries client accounts first, so a shared email would land this
  // person in the client portal.
  if (await Client.findOne({ email: clean, password: { $exists: true, $ne: null } })) {
    throw new AccountError('A client signs in with this email. Use a different email for the login.', 409);
  }
  return clean;
}

async function createLoginFor(employee, { email, password }, req) {
  const parts = String(employee.Name || '').trim().split(/\s+/).filter(Boolean);
  const hash = await bcrypt.hash(String(password), 10);
  const user = await User.create({
    First_Name: parts[0] || 'Employee',
    // Last_Name is required on users; a one-word name gets a dash, which can
    // be corrected on the Users page.
    Last_Name: parts.slice(1).join(' ') || '-',
    Email: email,
    Password: hash,
    Confirm_Password: hash,
    // No permissions are granted: until someone gives them more, the only
    // thing this login opens is the employee's own portal.
    Role: 'Employee',
  });
  await logUserAction(
    req.user?._id, 'user_created',
    `Created a login for employee ${employee.Name} (${email})`,
    { userId: user._id, email, employeeId: employee._id }, req,
  );
  return user;
}

// Body shape shared by create-employee and the account endpoint:
//   { mode: 'create', email?, password }   — new user, email defaults to the employee's
//   { mode: 'link', userId }               — existing user
async function prepareAccount(account, employeeLike, employeeId = null) {
  if (!account || !account.mode) return null;
  if (account.mode === 'link') {
    if (!account.userId) throw new AccountError('Pick the user to link.');
    await checkLinkable(account.userId, employeeId);
    return { mode: 'link', userId: account.userId };
  }
  if (account.mode === 'create') {
    const email = await checkNewLogin({ email: account.email || employeeLike.Email, password: account.password });
    return { mode: 'create', email, password: account.password };
  }
  throw new AccountError('Unknown account option.');
}

async function applyAccount(plan, employee, req) {
  const userId = plan.mode === 'link' ? plan.userId : (await createLoginFor(employee, plan, req))._id;
  employee.userId = userId;
  await employee.save();
  await logRecordChange({
    req, verb: 'updated', entityType: 'Employee', module: 'Employees', doc: employee,
    extra: { loginLinked: String(userId), how: plan.mode },
  });
}

// ─── CRUD ───────────────────────────────────────────────────────────────────

export async function createEmployee(req, res) {
  try {
    const data = pickEditable(req.body);

    // A login can be set up on the same form, but only by an administrator —
    // the same rule as creating users anywhere else.
    let plan = null;
    if (req.body.account?.mode) {
      if (req.user?.Role !== 'Admin') {
        return res.status(403).json({ message: 'Only an administrator can give an employee a login.' });
      }
      plan = await prepareAccount(req.body.account, data);
    }

    const employee = await Employee.create(data);
    await logRecordChange({ req, verb: 'created', entityType: 'Employee', module: 'Employees', doc: employee });

    if (plan) {
      try {
        await applyAccount(plan, employee, req);
      } catch (err) {
        // Checked a moment ago, so this is a race (the email was just taken).
        // Keep the employee; say what did not happen.
        const out = await populated(employee._id);
        return res.status(201).json({
          message: 'Employee created, but the login could not be set up',
          accountError: err.message,
          employee: out,
        });
      }
    }

    res.status(201).json({ message: "Employee created successfully", employee: await populated(employee._id) });
  } catch (error) {
    if (error instanceof AccountError) return res.status(error.status).json({ message: error.message });
    res.status(500).json({ message: "Error creating employee", error: error.message });
  }
}

export async function getEmployees(req, res) {
  try {
    const { name, designation } = req.query;
    const filter = {};
    if (name) filter.Name = { $regex: name, $options: 'i' };
    if (designation) filter.designation = designation;
    const employees = await Employee.find(filter).select(HIDDEN).populate('userId', USER_FIELDS);
    res.status(200).json({ message: "Employees fetched successfully", employees });
  } catch (error) {
    res.status(500).json({ message: "Error fetching employees", error });
  }
}

export async function getEmployeeById(req, res) {
  try {
    const employee = await populated(req.params.id);
    if (!employee) return res.status(404).json({ message: "Employee not found" });
    res.status(200).json({ message: "Employee found", employee });
  } catch (error) {
    res.status(500).json({ message: "Error fetching employee", error });
  }
}

export async function updateEmployee(req, res) {
  try {
    const employee = await Employee.findByIdAndUpdate(req.params.id, pickEditable(req.body), { new: true, runValidators: true })
      .select(HIDDEN).populate('userId', USER_FIELDS);
    if (!employee) return res.status(404).json({ message: "Employee not found" });
    await logRecordChange({ req, verb: 'updated', entityType: 'Employee', module: 'Employees', doc: employee });
    res.status(200).json({ message: "Employee updated successfully", employee });
  } catch (error) {
    res.status(500).json({ message: "Error updating employee", error: error.message });
  }
}

export async function deleteEmployee(req, res) {
  try {
    const employee = await Employee.findByIdAndDelete(req.params.id);
    if (!employee) return res.status(404).json({ message: "Employee not found" });
    // The linked user is left alone: they may do other work in the CRM. Their
    // portal simply has nothing to show any more.
    await logRecordChange({ req, verb: 'deleted', entityType: 'Employee', module: 'Employees', doc: employee });
    res.status(200).json({ message: "Employee deleted successfully" });
  } catch (error) {
    res.status(500).json({ message: "Error deleting employee", error });
  }
}

// ─── Account endpoints (admin only — see routes) ────────────────────────────

// POST /api/employees/:id/account  { mode: 'create' | 'link', ... }
export async function setEmployeeAccount(req, res) {
  try {
    const employee = await Employee.findById(req.params.id).select(HIDDEN);
    if (!employee) return res.status(404).json({ message: "Employee not found" });
    if (employee.userId) {
      return res.status(409).json({ message: 'This employee already has a login. Unlink it first to change it.' });
    }
    const plan = await prepareAccount(req.body, employee, employee._id);
    if (!plan) return res.status(400).json({ message: 'Choose to create a login or link a user.' });
    await applyAccount(plan, employee, req);
    res.status(200).json({ message: 'Login linked', employee: await populated(employee._id) });
  } catch (error) {
    if (error instanceof AccountError) return res.status(error.status).json({ message: error.message });
    res.status(500).json({ message: 'Error linking the login', error: error.message });
  }
}

// DELETE /api/employees/:id/account — the user keeps existing and can still
// sign in; they just stop seeing this employee's portal.
export async function unlinkEmployeeAccount(req, res) {
  try {
    const employee = await Employee.findById(req.params.id).select(HIDDEN);
    if (!employee) return res.status(404).json({ message: "Employee not found" });
    const was = employee.userId;
    employee.userId = null;
    await employee.save();
    await logRecordChange({
      req, verb: 'updated', entityType: 'Employee', module: 'Employees', doc: employee,
      extra: { loginUnlinked: was ? String(was) : null },
    });
    res.status(200).json({ message: 'Login unlinked', employee: await populated(employee._id) });
  } catch (error) {
    res.status(500).json({ message: 'Error unlinking the login', error: error.message });
  }
}
