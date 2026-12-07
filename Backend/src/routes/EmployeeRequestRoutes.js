import express from "express";
import {
  getEmployeeRequests, countPendingRequests, approveEmployeeRequest, rejectEmployeeRequest,
} from "../controllers/EmployeeRequestController.js";
import { authMiddleware, staffOnly, adminOnly } from "../middleware/authMiddleware.js";

// Approving employee requests is for administrators only (as decided —
// deliberately not a grantable permission).
const router = express.Router();
router.use(authMiddleware, staffOnly, adminOnly);

router.get("/", getEmployeeRequests);
router.get("/count", countPendingRequests);
router.post("/:id/approve", approveEmployeeRequest);
router.post("/:id/reject", rejectEmployeeRequest);

export default router;
