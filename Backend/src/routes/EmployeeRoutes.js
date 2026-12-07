import express from "express";
import {
  createEmployee, getEmployees, getEmployeeById, updateEmployee, deleteEmployee,
  setEmployeeAccount, unlinkEmployeeAccount,
} from "../controllers/EmployeeController.js";

import { authMiddleware, staffOnly, adminOnly } from "../middleware/authMiddleware.js";
import { requirePermission } from "../middleware/permissionMiddleware.js";

const router = express.Router();
// Staff records hold CNIC, salary, address and bank account numbers. These
// routes used to be reachable with no token at all.
router.use(authMiddleware, staffOnly);

router.post("/", requirePermission("add_employees"), createEmployee);
router.get("/", requirePermission("view_employees"), getEmployees);
router.get("/:id", requirePermission("view_employees"), getEmployeeById);
router.put("/:id", requirePermission("edit_employees"), updateEmployee);
router.delete("/:id", requirePermission("delete_employees"), deleteEmployee);

// Giving an employee a login creates or attaches a user account, which is an
// administrator action everywhere else in the CRM — so it is here too.
router.post("/:id/account", adminOnly, setEmployeeAccount);
router.delete("/:id/account", adminOnly, unlinkEmployeeAccount);

export default router;
