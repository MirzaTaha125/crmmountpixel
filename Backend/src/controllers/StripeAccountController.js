import StripeAccount from '../model/StripeAccount.js';
import User from '../model/User.js';
import Invoice from '../model/Invoice.js';
import { encryptSecret, decryptSecret, maskSecret } from '../utils/secretBox.js';
import { verifyStripeKey } from '../services/stripeService.js';
import { logRecordChange } from '../services/activityLogService.js';

// The key never leaves the server. Everything the UI needs to tell one account
// from another is in the label and the hint.
const publicShape = (doc) => {
  const o = doc.toObject ? doc.toObject() : { ...doc };
  delete o.secretKey;
  delete o.webhookSecret;
  return o;
};

// Resolves the Stripe key a given user raises invoices through.
//
// Used by the invoice flow rather than by this controller's own routes, and
// returns the account document too so the invoice can be stamped with it.
// Falls back to the key in .env, which is how everyone worked before payment
// accounts existed.
export async function resolveStripeForUser(user) {
  if (!user?.stripeAccountId) return { account: null, secretKey: null };

  const account = await StripeAccount.findById(user.stripeAccountId).select('+secretKey');
  if (!account) return { account: null, secretKey: null };
  if (account.status !== 'active') {
    throw new Error(`The payment account "${account.label}" is disabled.`);
  }

  const secretKey = decryptSecret(account.secretKey);
  if (!secretKey) {
    throw new Error(`The key for "${account.label}" could not be read. Re-enter it under Payment accounts.`);
  }
  return { account, secretKey };
}

// The key an existing invoice was raised on, so a status sync or a
// cancellation years later still talks to the right Stripe account.
export async function resolveStripeForInvoice(invoice) {
  if (!invoice?.stripeAccountId) return null;
  const account = await StripeAccount.findById(invoice.stripeAccountId).select('+secretKey');
  if (!account) return null;
  return decryptSecret(account.secretKey) || null;
}

export async function getStripeAccounts(req, res) {
  try {
    const accounts = await StripeAccount.find().sort({ createdAt: -1 });

    // How many people and invoices hang off each account — the two things an
    // administrator wants to know before disabling or deleting one.
    const [userCounts, invoiceCounts] = await Promise.all([
      User.aggregate([
        { $match: { stripeAccountId: { $ne: null } } },
        { $group: { _id: '$stripeAccountId', n: { $sum: 1 } } },
      ]),
      Invoice.aggregate([
        { $match: { stripeAccountId: { $ne: null } } },
        { $group: { _id: '$stripeAccountId', n: { $sum: 1 } } },
      ]),
    ]);
    const users = new Map(userCounts.map((r) => [String(r._id), r.n]));
    const invoices = new Map(invoiceCounts.map((r) => [String(r._id), r.n]));

    res.json({
      accounts: accounts.map((a) => ({
        ...publicShape(a),
        userCount: users.get(String(a._id)) || 0,
        invoiceCount: invoices.get(String(a._id)) || 0,
      })),
    });
  } catch (error) {
    res.status(500).json({ message: 'Error fetching payment accounts', error: error.message });
  }
}

export async function createStripeAccount(req, res) {
  try {
    const { label, secretKey, webhookSecret, isExternal, brand, notes } = req.body;
    if (!label?.trim()) return res.status(400).json({ message: 'Give this account a name.' });
    if (!secretKey?.trim()) return res.status(400).json({ message: 'A Stripe secret key is required.' });

    const key = secretKey.trim();
    if (!/^(sk|rk)_(test|live)_/.test(key)) {
      return res.status(400).json({
        message: 'That does not look like a Stripe secret key. It should start with sk_ or rk_.',
      });
    }

    // Checked before it is stored, so a typo is caught here rather than on the
    // first real invoice.
    try {
      await verifyStripeKey(key);
    } catch (err) {
      return res.status(400).json({ message: `Stripe rejected that key: ${err.message}` });
    }

    const account = await StripeAccount.create({
      label: label.trim(),
      secretKey: encryptSecret(key),
      keyHint: maskSecret(key),
      webhookSecret: webhookSecret?.trim() ? encryptSecret(webhookSecret.trim()) : '',
      isExternal: !!isExternal,
      brand: isExternal ? '' : (brand?.trim() || ''),
      notes: notes?.trim() || '',
      createdBy: req.user?._id || null,
    });

    await logRecordChange({
      req, verb: 'created', entityType: 'StripeAccount', module: 'Payments', doc: account,
    });
    res.status(201).json({ message: 'Payment account added', account: publicShape(account) });
  } catch (error) {
    res.status(500).json({ message: 'Error adding payment account', error: error.message });
  }
}

export async function updateStripeAccount(req, res) {
  try {
    const account = await StripeAccount.findById(req.params.id);
    if (!account) return res.status(404).json({ message: 'Payment account not found' });

    const { label, secretKey, webhookSecret, isExternal, brand, notes, status } = req.body;

    if (label !== undefined) account.label = label.trim();
    if (notes !== undefined) account.notes = notes.trim();
    if (status !== undefined && ['active', 'disabled'].includes(status)) account.status = status;
    if (isExternal !== undefined) account.isExternal = !!isExternal;
    if (brand !== undefined) account.brand = account.isExternal ? '' : brand.trim();

    // A blank key means "leave it alone" — the UI never has the real one to
    // send back, so an empty field must not wipe it.
    if (secretKey?.trim()) {
      const key = secretKey.trim();
      if (!/^(sk|rk)_(test|live)_/.test(key)) {
        return res.status(400).json({ message: 'That does not look like a Stripe secret key.' });
      }
      try {
        await verifyStripeKey(key);
      } catch (err) {
        return res.status(400).json({ message: `Stripe rejected that key: ${err.message}` });
      }
      account.secretKey = encryptSecret(key);
      account.keyHint = maskSecret(key);
    }
    if (webhookSecret?.trim()) account.webhookSecret = encryptSecret(webhookSecret.trim());

    await account.save();
    await logRecordChange({
      req, verb: 'updated', entityType: 'StripeAccount', module: 'Payments', doc: account,
    });
    res.json({ message: 'Payment account updated', account: publicShape(account) });
  } catch (error) {
    res.status(500).json({ message: 'Error updating payment account', error: error.message });
  }
}

export async function deleteStripeAccount(req, res) {
  try {
    const account = await StripeAccount.findById(req.params.id);
    if (!account) return res.status(404).json({ message: 'Payment account not found' });

    // Invoices keep a reference to the account they were raised on, and need it
    // to sync their status. Disabling stops new invoices without breaking the
    // old ones, so that is offered instead of a cascade.
    const invoiceCount = await Invoice.countDocuments({ stripeAccountId: account._id });
    if (invoiceCount > 0) {
      return res.status(409).json({
        message: `${invoiceCount} invoice${invoiceCount === 1 ? ' was' : 's were'} raised on this account, `
          + 'so it cannot be deleted. Disable it instead — existing invoices keep working, '
          + 'and no new ones can be raised.',
      });
    }

    await User.updateMany({ stripeAccountId: account._id }, { $set: { stripeAccountId: null } });
    await account.deleteOne();

    await logRecordChange({
      req, verb: 'deleted', entityType: 'StripeAccount', module: 'Payments', doc: account,
    });
    res.json({ message: 'Payment account deleted' });
  } catch (error) {
    res.status(500).json({ message: 'Error deleting payment account', error: error.message });
  }
}

// Re-checks a stored key against Stripe, for when an invoice fails and nobody
// is sure whether the key was revoked.
export async function testStripeAccount(req, res) {
  try {
    const account = await StripeAccount.findById(req.params.id).select('+secretKey');
    if (!account) return res.status(404).json({ message: 'Payment account not found' });

    const key = decryptSecret(account.secretKey);
    if (!key) return res.status(400).json({ message: 'The stored key could not be read. Re-enter it.' });

    const result = await verifyStripeKey(key);
    res.json({ message: 'That key works.', ...result });
  } catch (error) {
    res.status(400).json({ message: `Stripe rejected that key: ${error.message}` });
  }
}
