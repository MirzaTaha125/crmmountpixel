import AdSpend from '../model/AdSpend.js';
import AdCampaign from '../model/AdCampaign.js';
import Expense from '../model/Expense.js';
import MarketingMetric from '../model/MarketingMetric.js';

// Ad accounts bill in their own currency; expenses are held in USD.
const rate = () => Number(process.env.PKR_TO_USD_RATE) || 280;

export const toUsd = (amount, currency) => (
  String(currency).toUpperCase() === 'PKR'
    ? Math.round(((Number(amount) || 0) / rate()) * 100) / 100
    : Math.round((Number(amount) || 0) * 100) / 100
);

/**
 * Takes a report from an ad platform and writes it down.
 *
 * Each row is one campaign's total for the month so far. Everything is
 * upserted on (source, campaign, month, year), so the same report can arrive
 * any number of times without the figures growing — which is what makes a
 * daily script safe, and what lets a missed day fix itself on the next run.
 *
 * Campaigns are registered as they appear, unmapped. Nothing is dropped for
 * want of a brand: unmapped spend is recorded and shown, it just cannot be
 * posted to a brand's expenses yet.
 */
export async function ingestReport({ source, accountId = '', month, year, rows = [] }) {
  const results = { seen: 0, newCampaigns: 0, total: 0, currency: null };

  for (const row of rows) {
    const campaignId = String(row.campaignId || '').trim();
    if (!campaignId) continue;

    const cost = Number(row.cost) || 0;
    const currency = (row.currency || 'USD').toUpperCase();
    results.currency = results.currency || currency;

    // Register the campaign the first time it is seen, so it turns up on the
    // mapping screen waiting for a brand.
    const existing = await AdCampaign.findOne({ source, campaignId });
    if (!existing) {
      await AdCampaign.create({
        source,
        campaignId,
        campaignName: row.campaignName || '',
        accountId,
        channel: source === 'meta' ? 'SMM' : 'PPC',
      });
      results.newCampaigns += 1;
    } else {
      // Keep the name current — campaigns get renamed, ids do not change.
      existing.campaignName = row.campaignName || existing.campaignName;
      existing.accountId = accountId || existing.accountId;
      existing.lastSeenAt = new Date();
      await existing.save();
    }

    // Only what the report actually carries. A report that leaves the
    // engagement figures out — a cut-down script, a partial export — must not
    // overwrite real numbers with zeroes. Within a month these only ever go
    // up, so the last figure seen is the right one to keep.
    const set = {
      campaignName: row.campaignName || '',
      accountId,
      cost,
      currency,
      lastSyncedAt: new Date(),
    };
    for (const key of ['impressions', 'clicks', 'conversions']) {
      if (row[key] !== undefined && row[key] !== null && row[key] !== '') {
        set[key] = Number(row[key]) || 0;
      }
    }

    await AdSpend.findOneAndUpdate(
      { source, campaignId, month, year },
      { $set: set },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );

    results.seen += 1;
    results.total += cost;
  }

  return results;
}

/**
 * A month's spend, campaign by campaign, with each one's brand attached.
 *
 * Unmapped campaigns come first: an unanswered question should be the thing
 * you see, not something to scroll for.
 */
export async function monthlySpend({ month, year, source }) {
  const filter = { month, year };
  if (source) filter.source = source;

  const spend = await AdSpend.find(filter).lean();
  const campaigns = await AdCampaign.find(
    source ? { source } : {},
  ).populate('brandId', 'name mainColor').lean();

  const byCampaign = new Map(campaigns.map((c) => [`${c.source}:${c.campaignId}`, c]));

  const rows = spend.map((s) => {
    const meta = byCampaign.get(`${s.source}:${s.campaignId}`) || {};
    return {
      ...s,
      // The mapping hangs off the campaign record, not the spend row, so the
      // screen needs its id to be able to change the brand.
      campaignDocId: meta._id || null,
      costUsd: toUsd(s.cost, s.currency),
      brand: meta.brandId || null,
      channel: meta.channel || (s.source === 'meta' ? 'SMM' : 'PPC'),
      ignored: !!meta.ignored,
      mapped: Boolean(meta.brandId) || !!meta.ignored,
      costPerConversion: s.conversions > 0
        ? Math.round((toUsd(s.cost, s.currency) / s.conversions) * 100) / 100
        : null,
    };
  });

  rows.sort((a, b) => {
    if (a.mapped !== b.mapped) return a.mapped ? 1 : -1;  // unanswered first
    return b.costUsd - a.costUsd;                          // then biggest spend
  });

  const counted = rows.filter((r) => !r.ignored);
  return {
    rows,
    totals: {
      spend: counted.reduce((s, r) => s + r.costUsd, 0),
      clicks: counted.reduce((s, r) => s + r.clicks, 0),
      conversions: counted.reduce((s, r) => s + r.conversions, 0),
      campaigns: counted.length,
      unmapped: rows.filter((r) => !r.mapped).length,
      unmappedSpend: rows.filter((r) => !r.mapped).reduce((s, r) => s + r.costUsd, 0),
    },
  };
}

/**
 * Rolls a month's campaign spend up into one expense per brand per source.
 *
 * Keyed on `adSpendRef`, so running it again as the month fills out rewrites
 * the same expense rather than adding another. Unmapped campaigns are left
 * out and reported back — posting them to nobody would be worse than leaving
 * them visible.
 */
export async function postMonthToExpenses({ month, year, source, userId }) {
  const { rows } = await monthlySpend({ month, year, source });

  const posted = [];
  const skipped = rows.filter((r) => !r.mapped).map((r) => ({
    campaign: r.campaignName || r.campaignId,
    spend: r.costUsd,
  }));

  // One bucket per brand per source: that is what an expense row means.
  const buckets = new Map();
  for (const row of rows) {
    if (!row.brand || row.ignored) continue;
    const key = `${row.source}:${row.brand._id}`;
    if (!buckets.has(key)) {
      buckets.set(key, { source: row.source, brand: row.brand, channel: row.channel, usd: 0, campaigns: [] });
    }
    const bucket = buckets.get(key);
    bucket.usd += row.costUsd;
    bucket.campaigns.push(row.campaignName || row.campaignId);
  }

  const monthName = new Date(year, month - 1, 1)
    .toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });

  for (const bucket of buckets.values()) {
    const ref = `${bucket.source}:${bucket.brand._id}:${year}-${String(month).padStart(2, '0')}`;
    const platform = bucket.source === 'meta' ? 'Meta Ads' : 'Google Ads';

    const expense = await Expense.findOneAndUpdate(
      { adSpendRef: ref },
      {
        $set: {
          title: `${platform} — ${bucket.brand.name} — ${monthName}`,
          description: `${bucket.campaigns.length} campaign${bucket.campaigns.length === 1 ? '' : 's'}: `
            + bucket.campaigns.slice(0, 8).join(', ')
            + (bucket.campaigns.length > 8 ? ', …' : ''),
          amount: Math.round(bucket.usd * 100) / 100,
          currency: 'USD',
          category: bucket.channel === 'SMM' ? 'Marketing/SMM' : 'Marketing/PPC',
          brand: bucket.brand.name,
          // The first of the month: the expense belongs to the month, not to
          // whichever day the rollup happened to run.
          expenseDate: new Date(year, month - 1, 1),
          adSpendRef: ref,
          createdBy: userId || null,
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );

    // The marketing figures track the same number from the other side.
    await MarketingMetric.findOneAndUpdate(
      { brandId: bucket.brand._id, channel: bucket.channel, month, year },
      { $set: { actualSpend: Math.round(bucket.usd * 100) / 100, updatedBy: userId || null } },
      { upsert: true, setDefaultsOnInsert: true },
    ).catch(() => { /* a metrics row is a nicety, not the point */ });

    posted.push({
      brand: bucket.brand.name,
      amount: expense.amount,
      campaigns: bucket.campaigns.length,
      expenseId: expense._id,
    });
  }

  return { posted, skipped };
}
