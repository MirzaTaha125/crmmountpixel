import crypto from 'crypto';
import StripeAccount from '../model/StripeAccount.js';
import AffiliateLink from '../model/AffiliateLink.js';
import { encryptSecret, decryptSecret, maskSecret } from '../utils/secretBox.js';
import {
  verifyStripeKey, getPaymentLinkTotals, deactivateStripePaymentLink,
} from './stripeService.js';

// The same key pasted for two affiliates is one account, not two. Ciphertext
// can't be compared because every record gets its own IV, so keys are
// recognised by a hash of the key itself.
const fingerprint = (key) => crypto.createHash('sha256').update(String(key)).digest('hex');

/**
 * Turns a pasted Stripe key into a StripeAccount, reusing one we already hold.
 *
 * Verifies the key with Stripe before storing it, so a typo is caught while
 * the admin is still looking at the form rather than on the first payment link.
 */
export async function attachStripeKey({ secretKey, label, userId }) {
  const key = String(secretKey || '').trim();
  if (!key) throw new Error('A Stripe secret key is required for an affiliated account.');
  if (!/^(sk|rk)_(test|live)_/.test(key)) {
    throw new Error('That does not look like a Stripe secret key. It should start with sk_ or rk_.');
  }

  const fp = fingerprint(key);
  const existing = await StripeAccount.findOne({ keyFingerprint: fp });
  if (existing) return existing;

  try {
    await verifyStripeKey(key);
  } catch (err) {
    throw new Error(`Stripe rejected that key: ${err.message}`);
  }

  return StripeAccount.create({
    label: label || 'Affiliated account',
    secretKey: encryptSecret(key),
    keyHint: maskSecret(key),
    keyFingerprint: fp,
    // An affiliate collects into an account we do not own the revenue of, so it
    // stays out of our accounting runs and reports. Our share of it is the
    // commission, which is worked out from the links rather than from revenue.
    isExternal: true,
    createdBy: userId || null,
  });
}

/** The usable key for an account, or null when it cannot be read. */
export async function keyForAccount(accountId) {
  if (!accountId) return null;
  const account = await StripeAccount.findById(accountId).select('+secretKey');
  if (!account) return null;
  if (account.status !== 'active') return null;
  return decryptSecret(account.secretKey) || null;
}

/**
 * Asks Stripe what each of these links has collected and stores the answer.
 *
 * Only ever called from an explicit refresh. Figures are written to the records
 * with a timestamp so the screen can say when they were last checked, rather
 * than implying they are live.
 */
export async function refreshAffiliateLinks(links) {
  const keyCache = new Map();
  const now = new Date();
  let checked = 0;
  const failures = [];

  for (const link of links) {
    if (!link.stripePaymentLinkId) continue;

    const accountId = String(link.stripeAccountId || '');
    if (!keyCache.has(accountId)) keyCache.set(accountId, await keyForAccount(link.stripeAccountId));
    const key = keyCache.get(accountId);
    if (!key) { failures.push(`${link.service}: no usable key`); continue; }

    try {
      const { paidCount, paidAmount } = await getPaymentLinkTotals(link.stripePaymentLinkId, key);
      link.paidCount = paidCount;
      link.paidAmount = paidAmount;
      link.lastSyncedAt = now;

      // Past its closing date — stop it taking any more, once.
      if (link.status === 'active' && link.expiresAt && link.expiresAt < now) {
        await deactivateStripePaymentLink(link.stripePaymentLinkId, key);
        link.status = 'expired';
      }

      await link.save();
      checked += 1;
    } catch (err) {
      failures.push(`${link.service}: ${err.message}`);
    }
  }

  return { checked, failures };
}

/**
 * Adds up a set of links the way the affiliate screen reads them.
 *
 *   collected  — what Stripe says has actually been paid
 *   commission — our share of that, at the rate held on each link
 *   awaiting   — the face value of links nobody has paid yet
 *
 * "Awaiting" is only meaningful for links with no payment against them: a
 * reusable link that has been paid three times has no outstanding amount to
 * speak of, so counting its face value again would invent money.
 */
export function summariseLinks(links) {
  return links.reduce((acc, l) => {
    const paid = Number(l.paidAmount) || 0;
    acc.links += 1;
    acc.collected += paid;
    acc.commission += paid * ((Number(l.commissionPercent) || 0) / 100);
    if ((Number(l.paidCount) || 0) > 0) {
      acc.paidLinks += 1;
    } else {
      acc.awaitingLinks += 1;
      acc.awaiting += Number(l.amount) || 0;
    }
    return acc;
  }, { links: 0, collected: 0, commission: 0, awaiting: 0, paidLinks: 0, awaitingLinks: 0 });
}

export { fingerprint as keyFingerprint };
export { AffiliateLink };
