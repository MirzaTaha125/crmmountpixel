import express from "express";
import {
  getMyEmployee, getMySalaries, getMyPayslip, getMyLoans,
  getMyRequests, createMyRequest, cancelMyRequest,
} from "../controllers/EmployeeSelfController.js";
import { authMiddleware, staffOnly } from "../middleware/authMiddleware.js";

// /api/me — an employee's own portal. No permission is needed: every handler
// is scoped to the employee linked to the signed-in user.
const router = express.Router();
router.use(authMiddleware, staffOnly);

router.get("/employee", getMyEmployee);
router.get("/salaries", getMySalaries);
router.get("/salaries/:id/payslip", getMyPayslip);
router.get("/loans", getMyLoans);
router.get("/requests", getMyRequests);
router.post("/requests", createMyRequest);
router.post("/requests/:id/cancel", cancelMyRequest);

export default router;
