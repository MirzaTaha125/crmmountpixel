import mongoose from 'mongoose';

// A Stripe account the business can raise invoices through.
//
// Administrators add these and assign one to a user; several users can share
// the same account, and each still only sees the invoices they raised
// themselves. The user never sees the key.
const stripeAccountSchema = new mongoose.Schema({
  label: {
    type: String,
    required: true,
    trim: true,     // "Mount Pixels — live", "Partner: Acme Media"
  },

  // Encrypted at rest (see utils/secretBox.js). Never selected by default, so
  // a careless `.find()` somewhere else can't leak it into a response.
  secretKey: {
    type: String,
    required: true,
    select: false,
  },

  // Last few characters, kept in the clear purely so the UI can show which key
  // is which without ever decrypting one.
  keyHint: { type: String, default: '' },

  // SHA-256 of the key. Ciphertext can't be compared (every record gets its own
  // IV), so this is how we recognise a key we already hold — pasting the same
  // key for a second affiliate reuses the account rather than duplicating it.
  keyFingerprint: { type: String, default: '', index: true },

  // Each Stripe account signs its webhooks with its own secret, so every
  // account gets its own endpoint: /api/invoices/webhook/stripe/<id>
  webhookSecret: {
    type: String,
    default: '',
    select: false,
  },

  // Whose money this is.
  //
  // `external` means the account belongs to somebody else — a partner we are
  // raising invoices for. Those invoices are deliberately kept out of our
  // accounting runs and reports, because that revenue is not ours. Getting
  // this wrong quietly inflates months of figures, which is why it is a
  // required decision rather than a default.
  isExternal: { type: Boolean, default: false },

  // For our own accounts: which brand the revenue belongs under. Ignored when
  // isExternal is true.
  brand: { type: String, trim: true, default: '' },

  status: {
    type: String,
    enum: ['active', 'disabled'],
    default: 'active',
  },

  notes: { type: String, trim: true, default: '' },

  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
}, { timestamps: true });

stripeAccountSchema.index({ status: 1 });

export default mongoose.model('StripeAccount', stripeAccountSchema);
