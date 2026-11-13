import crypto from 'crypto';
import AdCampaign from '../model/AdCampaign.js';
import AdSpend from '../model/AdSpend.js';
import { ingestReport, monthlySpend, postMonthToExpenses } from '../services/adSpendService.js';
import { logRecordChange } from '../services/activityLogService.js';

// The reporting script runs inside the ad platform and has no CRM login, so it
// carries a shared token instead. Compared in constant time: a plain === on a
// secret leaks its length and prefix to anyone who can measure the reply.
function tokenOk(given) {
  const expected = process.env.ADS_INGEST_TOKEN || '';
  if (!expected || !given) return false;
  const a = Buffer.from(String(given));
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

const period = (req) => {
  const now = new Date();
  const month = Number(req.query.month ?? req.body?.month) || now.getMonth() + 1;
  const year = Number(req.query.year ?? req.body?.year) || now.getFullYear();
  return { month, year };
};

// POST /api/ad-spend/ingest — public, token-authenticated.
//
// Called by the script in the ad account, once a day, with the month's running
// totals per campaign.
export async function ingestAdSpend(req, res) {
  try {
    if (!tokenOk(req.headers['x-ads-token'])) {
      return res.status(401).json({ message: 'Bad or missing token' });
    }

    const { source = 'google', accountId = '', rows } = req.body || {};
    if (!['google', 'meta'].includes(source)) {
      return res.status(400).json({ message: 'source must be "google" or "meta"' });
    }
    if (!Array.isArray(rows)) {
      return res.status(400).json({ message: 'rows must be an array' });
    }

    const { month, year } = period(req);
    if (!(month >= 1 && month <= 12) || !(year >= 2000 && year <= 2100)) {
      return res.status(400).json({ message: 'A valid month and year are required' });
    }

    const result = await ingestReport({ source, accountId, month, year, rows });
    res.json({
      message: `${result.seen} campaign${result.seen === 1 ? '' : 's'} recorded for ${month}/${year}`,
      ...result,
    });
  } catch (error) {
    console.error('Ad spend ingest failed:', error);
    res.status(500).json({ message: 'Could not record that report', error: error.message });
  }
}

// GET /api/ad-spend?month=&year=&source=
export async function getAdSpend(req, res) {
  try {
    const { month, year } = period(req);
    res.json({ month, year, ...(await monthlySpend({ month, year, source: req.query.source })) });
  } catch (error) {
    res.status(500).json({ message: 'Could not load ad spend', error: error.message });
  }
}

// GET /api/ad-spend/campaigns — the mapping list.
export async function getAdCampaigns(req, res) {
  try {
    const campaigns = await AdCampaign.find()
      .populate('brandId', 'name mainColor')
      .sort({ brandId: 1, campaignName: 1 })
      .lean();
    res.json({ campaigns });
  } catch (error) {
    res.status(500).json({ message: 'Could not load campaigns', error: error.message });
  }
}

// PUT /api/ad-spend/campaigns/:id — point a campaign at a brand.
export async function updateAdCampaign(req, res) {
  try {
    const campaign = await AdCampaign.findById(req.params.id);
    if (!campaign) return res.status(404).json({ message: 'Campaign not found' });

    const { brandId, channel, ignored } = req.body || {};
    if (brandId !== undefined) campaign.brandId = brandId || null;
    if (channel !== undefined && ['PPC', 'SMM'].includes(channel)) campaign.channel = channel;
    if (ignored !== undefined) campaign.ignored = !!ignored;
    await campaign.save();

    await logRecordChange({
      req, verb: 'updated', entityType: 'AdCampaign', module: 'Marketing', doc: campaign,
    });

    const populated = await AdCampaign.findById(campaign._id).populate('brandId', 'name mainColor').lean();
    res.json({ message: 'Campaign updated', campaign: populated });
  } catch (error) {
    res.status(500).json({ message: 'Could not update that campaign', error: error.message });
  }
}

// POST /api/ad-spend/post-expenses — roll a month up into brand expenses.
export async function postAdSpendExpenses(req, res) {
  try {
    const { month, year } = period(req);
    const { posted, skipped } = await postMonthToExpenses({
      month, year, source: req.body?.source, userId: req.user?._id,
    });

    const total = posted.reduce((s, p) => s + p.amount, 0);
    res.json({
      message: posted.length
        ? `${posted.length} expense${posted.length === 1 ? '' : 's'} posted, $${total.toFixed(2)} in total`
        : 'Nothing to post — no campaign has a brand yet',
      posted,
      skipped,
    });
  } catch (error) {
    res.status(500).json({ message: 'Could not post those expenses', error: error.message });
  }
}

// DELETE /api/ad-spend/:id — for a row sent in error.
export async function deleteAdSpend(req, res) {
  try {
    const row = await AdSpend.findByIdAndDelete(req.params.id);
    if (!row) return res.status(404).json({ message: 'Not found' });
    await logRecordChange({
      req, verb: 'deleted', entityType: 'AdSpend', module: 'Marketing', doc: row,
    });
    res.json({ message: 'Removed' });
  } catch (error) {
    res.status(500).json({ message: 'Could not remove that row', error: error.message });
  }
}
