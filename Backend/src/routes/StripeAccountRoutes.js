import express from 'express';
import {
  getStripeAccounts,
  createStripeAccount,
  updateStripeAccount,
  deleteStripeAccount,
  testStripeAccount,
} from '../controllers/StripeAccountController.js';
import { authMiddleware, adminOnly } from '../middleware/authMiddleware.js';

const router = express.Router();

// Administrators only, all of it. These records hold live Stripe keys: anyone
// who can list them can work out which accounts exist, and anyone who can edit
// them can point a user's invoices at an account of their choosing.
router.use(authMiddleware, adminOnly);

router.get('/', getStripeAccounts);
router.post('/', createStripeAccount);
// Before '/:id' so "test" is never read as an id.
router.post('/:id/test', testStripeAccount);
router.put('/:id', updateStripeAccount);
router.delete('/:id', deleteStripeAccount);

export default router;
