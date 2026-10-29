import AffiliateLink from '../model/AffiliateLink.js';
import User from '../model/User.js';
import { createStripePaymentLink, deactivateStripePaymentLink } from '../services/stripeService.js';
import { keyForAccount, refreshAffiliateLinks, summariseLinks } from '../services/affiliateService.js';
import { logRecordChange } from '../services/activityLogService.js';

const isAdmin = (req) => req.user?.Role === 'Admin';

const DAY = 24 * 60 * 60 * 1000;

function resolveExpiry({ expiresAt, expiresInDays }) {
  const days = Number(expiresInDays);
  if (days > 0) return new Date(Date.now() + days * DAY);
  if (expiresAt) {
    const d = new Date(expiresAt);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

// ─── The affiliate's own screen ─────────────────────────────────────────────

// POST /api/affiliate/links
export async function createAffiliateLink(req, res) {
  try {
    const {
      service, description, amount, clientName, clientEmail,
      expiresAt, expiresInDays,
    } = req.body;

    if (!service?.trim()) return res.status(400).json({ message: 'What is this payment for?' });
    const numAmount = parseFloat(amount);
    if (!(numAmount > 0)) return res.status(400).json({ message: 'Enter an amount greater than zero.' });

    const secretKey = await keyForAccount(req.user.stripeAccountId);
    if (!secretKey) {
      return res.status(400).json({
        message: 'No usable Stripe account is attached to your login. Ask an administrator to set one.',
      });
    }

    // Always one-time. Every link here is raised for a particular client and a
    // particular package, so a URL that keeps taking payments after the first
    // is a way to be paid twice by accident. Not a choice on the form, and not
    // a choice here either — `linkType` in the body is ignored.
    const oneTime = true;
    const link = new AffiliateLink({
      user: req.user._id,
      stripeAccountId: req.user.stripeAccountId,
      service: service.trim(),
      description: description?.trim() || '',
      amount: numAmount,
      linkType: 'one_time',
      clientName: clientName?.trim() || '',
      clientEmail: clientEmail?.trim() || '',
      // The form asks "expires in how many days", which is how people think
      // about it. An absolute date is still accepted for anything calling the
      // API directly.
      expiresAt: resolveExpiry({ expiresAt, expiresInDays }),
      // Snapshotted now, so a later change to this person's rate never rewrites
      // what we earned on links already out in the world.
      commissionPercent: Number(req.user.commissionPercent) || 0,
    });

    const created = await createStripePaymentLink({
      service: link.service,
      description: link.description,
      amount: numAmount,
      oneTime,
      clientName: link.clientName,
      clientEmail: link.clientEmail,
      metadata: { crmLinkId: String(link._id), crmUserId: String(req.user._id) },
      secretKey,
    });

    link.stripePaymentLinkId = created.paymentLinkId;
    link.stripeUrl = created.url;
    link.stripePriceId = created.priceId;
    link.stripeProductId = created.productId;
    await link.save();

    await logRecordChange({
      req, verb: 'created', entityType: 'AffiliateLink', module: 'Payments', doc: link,
    });

    res.status(201).json({ message: 'Payment link created', link });
  } catch (error) {
    console.error('createAffiliateLink error:', error);
    res.status(500).json({ message: 'Could not create that payment link', error: error.message });
  }
}

// GET /api/affiliate/links — the signed-in affiliate's own links, newest first.
export async function getMyAffiliateLinks(req, res) {
  try {
    const links = await AffiliateLink.find({ user: req.user._id }).sort({ createdAt: -1 });
    res.json({ links });
  } catch (error) {
    res.status(500).json({ message: 'Could not load your payment links', error: error.message });
  }
}

// DELETE /api/affiliate/links/:id — stops a link taking new payments.
//
// The record is kept rather than removed: it is the only thing tying a payment
// already made on Stripe back to who raised it and what our share was.
export async function disableAffiliateLink(req, res) {
  try {
    const filter = { _id: req.params.id };
    if (!isAdmin(req)) filter.user = req.user._id;

    const link = await AffiliateLink.findOne(filter);
    if (!link) return res.status(404).json({ message: 'Payment link not found' });

    const secretKey = await keyForAccount(link.stripeAccountId);
    if (secretKey && link.stripePaymentLinkId) {
      await deactivateStripePaymentLink(link.stripePaymentLinkId, secretKey);
    }
    link.status = 'disabled';
    await link.save();

    await logRecordChange({
      req, verb: 'updated', entityType: 'AffiliateLink', module: 'Payments', doc: link,
      extra: { disabled: true },
    });
    res.json({ message: 'Payment link disabled', link });
  } catch (error) {
    res.status(500).json({ message: 'Could not disable that link', error: error.message });
  }
}

// ─── The administrator's view ───────────────────────────────────────────────

// GET /api/affiliate/accounts
//
// Every affiliated account with what we last heard about it. Deliberately uses
// the stored figures rather than calling Stripe: the list would otherwise make
// one API call per link every time anyone opened it. The detail view has a
// refresh button for when fresh numbers are wanted.
export async function getAffiliateAccounts(req, res) {
  try {
    const users = await User.find({ isAffiliate: true })
      .select('-Password -Confirm_Password -workPassword')
      .populate('stripeAccountId', 'label keyHint status')
      .sort({ createdAt: -1 })
      .lean();

    const links = await AffiliateLink.find({ user: { $in: users.map((u) => u._id) } }).lean();
    const byUser = new Map();
    for (const link of links) {
      const k = String(link.user);
      if (!byUser.has(k)) byUser.set(k, []);
      byUser.get(k).push(link);
    }

    res.json({
      accounts: users.map((u) => ({
        ...u,
        account: u.stripeAccountId || null,
        stripeAccountId: u.stripeAccountId?._id || u.stripeAccountId || null,
        totals: summariseLinks(byUser.get(String(u._id)) || []),
        lastSyncedAt: (byUser.get(String(u._id)) || [])
          .reduce((latest, l) => (l.lastSyncedAt && (!latest || l.lastSyncedAt > latest) ? l.lastSyncedAt : latest), null),
      })),
    });
  } catch (error) {
    res.status(500).json({ message: 'Could not load affiliated accounts', error: error.message });
  }
}

// GET /api/affiliate/accounts/:userId
export async function getAffiliateAccount(req, res) {
  try {
    const user = await User.findOne({ _id: req.params.userId, isAffiliate: true })
      .select('-Password -Confirm_Password -workPassword')
      .populate('stripeAccountId', 'label keyHint status')
      .lean();
    if (!user) return res.status(404).json({ message: 'Affiliated account not found' });

    const links = await AffiliateLink.find({ user: user._id }).sort({ createdAt: -1 }).lean();

    res.json({
      account: { ...user, account: user.stripeAccountId || null },
      links,
      totals: summariseLinks(links),
    });
  } catch (error) {
    res.status(500).json({ message: 'Could not load that account', error: error.message });
  }
}

// POST /api/affiliate/accounts/:userId/refresh
//
// Asks Stripe about every one of this account's links and stores what it says.
// Slow by nature — one call per link — which is exactly why it is a button
// rather than something that happens on every page load.
export async function refreshAffiliateAccount(req, res) {
  try {
    const user = await User.findOne({ _id: req.params.userId, isAffiliate: true });
    if (!user) return res.status(404).json({ message: 'Affiliated account not found' });

    const links = await AffiliateLink.find({ user: user._id });
    const { checked, failures } = await refreshAffiliateLinks(links);

    const fresh = await AffiliateLink.find({ user: user._id }).sort({ createdAt: -1 }).lean();
    res.json({
      message: `${checked} ${checked === 1 ? 'link' : 'links'} checked`,
      checked,
      failures,
      links: fresh,
      totals: summariseLinks(fresh),
    });
  } catch (error) {
    res.status(500).json({ message: 'Could not refresh from Stripe', error: error.message });
  }
}
