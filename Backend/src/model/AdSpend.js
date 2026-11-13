import mongoose from 'mongoose';

// What one campaign spent in one month.
//
// Monthly rather than daily, because monthly is what gets looked at and what
// the accounting runs work in. The reporting script sends the month's running
// total each time it runs, and this is upserted — so running it twice in a day
// cannot double anything, and a missed day repairs itself on the next run.
const adSpendSchema = new mongoose.Schema({
  source: { type: String, enum: ['google', 'meta'], required: true },

  campaignId: { type: String, required: true, trim: true },
  campaignName: { type: String, trim: true, default: '' },
  accountId: { type: String, trim: true, default: '' },

  month: { type: Number, required: true, min: 1, max: 12 },
  year: { type: Number, required: true },

  // In the ad account's own currency. Converted when posted to expenses, which
  // are held in USD.
  cost: { type: Number, default: 0, min: 0 },
  currency: { type: String, default: 'USD', trim: true },

  // Google hands these back in the same report, and they are the other half of
  // what makes a spend figure mean anything.
  impressions: { type: Number, default: 0 },
  clicks: { type: Number, default: 0 },
  conversions: { type: Number, default: 0 },

  // When the platform last told us this figure. A month whose number has not
  // moved in days is worth noticing.
  lastSyncedAt: { type: Date, default: Date.now },
}, { timestamps: true });

// One row per campaign per month — this is what makes the upsert safe.
adSpendSchema.index({ source: 1, campaignId: 1, month: 1, year: 1 }, { unique: true });
adSpendSchema.index({ year: -1, month: -1 });

export default mongoose.model('AdSpend', adSpendSchema);
