import express from 'express';
import {
  createAffiliateLink,
  getMyAffiliateLinks,
  disableAffiliateLink,
  getAffiliateAccounts,
  getAffiliateAccount,
  refreshAffiliateAccount,
} from '../controllers/AffiliateController.js';
import { authMiddleware, staffOnly, adminOnly } from '../middleware/authMiddleware.js';

const router = express.Router();
router.use(authMiddleware, staffOnly);

// The affiliate's own screen. No permission check beyond being signed in:
// every one of these is scoped to req.user, so the worst an ordinary member of
// staff can do here is raise a link on their own account.
router.get('/links', getMyAffiliateLinks);
router.post('/links', createAffiliateLink);
router.delete('/links/:id', disableAffiliateLink);

// The administrator's view of everyone else's.
router.get('/accounts', adminOnly, getAffiliateAccounts);
router.get('/accounts/:userId', adminOnly, getAffiliateAccount);
router.post('/accounts/:userId/refresh', adminOnly, refreshAffiliateAccount);

export default router;
