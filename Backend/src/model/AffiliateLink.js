import mongoose from 'mongoose';

// A Stripe payment link raised by an affiliated account.
//
// Deliberately not the old `PaymentLink` model: that one is a PayPal invoice
// record with a CRM-hosted page, and bolting a second meaning onto it would
// have made both harder to read. This is a thin record of something that lives
// on Stripe — the link itself, and what we last heard about what it collected.
const affiliateLinkSchema = new mongoose.Schema({
  // Who raised it. This is the whole of the "they only see their own" rule.
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },

  // Which Stripe account it lives on. Needed to ask about it later, and the
  // account could be reassigned on the user after the fact.
  stripeAccountId: { type: mongoose.Schema.Types.ObjectId, ref: 'StripeAccount', default: null },

  service:     { type: String, required: true, trim: true },
  description: { type: String, trim: true, default: '' },
  amount:      { type: Number, required: true, min: 0 },
  currency:    { type: String, default: 'USD', trim: true },

  // one_time  — Stripe stops accepting payments after the first completed one
  // reusable  — can be paid any number of times
  linkType: { type: String, enum: ['one_time', 'reusable'], default: 'one_time' },

  clientName:  { type: String, trim: true, default: '' },
  clientEmail: { type: String, trim: true, lowercase: true, default: '' },

  // Stripe payment links have no expiry of their own, so we hold the date and
  // deactivate the link ourselves once it passes. See affiliateService.
  expiresAt: { type: Date, default: null },

  stripePaymentLinkId: { type: String, default: '' },
  stripeUrl:           { type: String, default: '' },
  stripePriceId:       { type: String, default: '' },
  stripeProductId:     { type: String, default: '' },

  status: {
    type: String,
    enum: ['active', 'expired', 'disabled'],
    default: 'active',
  },

  // Our cut, copied from the user at creation. Snapshotted on purpose: changing
  // someone's rate next month must not silently rewrite what we earned last
  // month.
  commissionPercent: { type: Number, default: 0, min: 0, max: 100 },

  // What Stripe last told us. Only ever written by an explicit refresh, so the
  // figures on screen always carry a "last checked" time rather than pretending
  // to be live.
  paidCount:    { type: Number, default: 0 },
  paidAmount:   { type: Number, default: 0 },
  lastSyncedAt: { type: Date, default: null },
}, { timestamps: true });

affiliateLinkSchema.index({ user: 1, createdAt: -1 });

export default mongoose.model('AffiliateLink', affiliateLinkSchema);
