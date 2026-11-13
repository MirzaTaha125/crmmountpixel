import mongoose from 'mongoose';

// Which brand an ad campaign is running for.
//
// The ad platforms do not know this: one Google Ads account runs campaigns for
// several brands, and the split lives in the head of whoever set them up. This
// is where that knowledge is written down, once, and it survives across months
// — a campaign mapped in January is still mapped in June.
const adCampaignSchema = new mongoose.Schema({
  source: {
    type: String,
    enum: ['google', 'meta'],
    required: true,
  },

  // The platform's own id. Stable across renames, which is why the mapping
  // hangs off it rather than off the name.
  campaignId: { type: String, required: true, trim: true },

  // Last name seen for it. Kept only so the mapping screen is readable.
  campaignName: { type: String, trim: true, default: '' },

  // The ad account it was seen in, for when more than one is reporting.
  accountId: { type: String, trim: true, default: '' },

  // Unset means nobody has said yet. Spend on an unmapped campaign is still
  // recorded — it just cannot be posted to a brand's expenses, and the screen
  // puts those at the top rather than letting them disappear.
  brandId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Brand',
    default: null,
  },

  // 'PPC' for search, 'SMM' for social. Decides which marketing figure the
  // spend lands against.
  channel: {
    type: String,
    enum: ['PPC', 'SMM'],
    default: 'PPC',
  },

  // Set when a campaign is deliberately left out — an internal test, say.
  // Different from unmapped: ignored spend is not a question waiting.
  ignored: { type: Boolean, default: false },

  firstSeenAt: { type: Date, default: Date.now },
  lastSeenAt: { type: Date, default: Date.now },
}, { timestamps: true });

adCampaignSchema.index({ source: 1, campaignId: 1 }, { unique: true });
adCampaignSchema.index({ brandId: 1 });

export default mongoose.model('AdCampaign', adCampaignSchema);
