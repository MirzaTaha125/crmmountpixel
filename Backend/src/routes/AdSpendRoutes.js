import express from 'express';
import {
  ingestAdSpend,
  getAdSpend,
  getAdCampaigns,
  updateAdCampaign,
  postAdSpendExpenses,
  deleteAdSpend,
} from '../controllers/AdSpendController.js';
import { authMiddleware, adminOnly } from '../middleware/authMiddleware.js';

const router = express.Router();

// The reporting script has no CRM login, so this one carries a shared token of
// its own and is mounted before the auth guard below.
router.post('/ingest', ingestAdSpend);

// Everything else is for administrators: ad spend becomes expenses, and
// expenses feed the accounting runs.
router.use(authMiddleware, adminOnly);

router.get('/', getAdSpend);
// Before '/:id' so "campaigns" is never read as an id.
router.get('/campaigns', getAdCampaigns);
router.put('/campaigns/:id', updateAdCampaign);
router.post('/post-expenses', postAdSpendExpenses);
router.delete('/:id', deleteAdSpend);

export default router;
