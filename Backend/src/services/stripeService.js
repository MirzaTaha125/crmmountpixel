import Stripe from 'stripe';

// One Stripe client per key, built on first use.
//
// This used to be a single global client reading STRIPE_SECRET_KEY. It is now
// keyed by the secret, because invoices can be raised through several accounts:
// the one in .env, and any account an administrator has added and assigned to a
// user. Callers pass the key; leaving it out still falls back to .env, so every
// existing call site keeps working.
const clients = new Map();

function getStripe(secretKey) {
  const key = secretKey || process.env.STRIPE_SECRET_KEY;
  if (!key) {
    throw new Error('No Stripe key available. Set STRIPE_SECRET_KEY in .env, or assign a payment account to this user.');
  }
  if (!clients.has(key)) clients.set(key, new Stripe(key));
  return clients.get(key);
}

// True if this is a Stripe test/sandbox key. Helpful for showing "test mode"
// hints in the CRM but never blocks anything.
export function isStripeTestMode(secretKey) {
  const key = secretKey || process.env.STRIPE_SECRET_KEY || '';
  return key.startsWith('sk_test_') || key.startsWith('rk_test_');
}

// Checks a key is usable before it is saved against an account, so a typo is
// caught at the point it is pasted rather than on the first real invoice.
// Returns what the key can tell us about itself without charging anything.
export async function verifyStripeKey(secretKey) {
  const stripe = new Stripe(secretKey);
  // The cheapest call that proves the key is live and has invoice access.
  const list = await stripe.invoices.list({ limit: 1 });
  return {
    ok: true,
    testMode: isStripeTestMode(secretKey),
    restricted: secretKey.startsWith('rk_'),
    invoiceCount: list.data.length,
  };
}

/**
 * Verify a webhook signature and parse the event.
 * Requires STRIPE_WEBHOOK_SECRET in .env (from the Stripe dashboard).
 * Throws on invalid signature.
 */
export function constructStripeEvent(rawBody, signature, { secretKey, webhookSecret } = {}) {
  const stripe = getStripe(secretKey);
  const secret = webhookSecret || process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) {
    throw new Error('No webhook signing secret. Add one to this payment account, or set STRIPE_WEBHOOK_SECRET in .env.');
  }
  return stripe.webhooks.constructEvent(rawBody, signature, secret);
}

/**
 * Create an invoice on Stripe for the given item and email it to the customer.
 * Mirrors createAndSendInvoice() from paypalService — always returns
 * { invoiceId, invoiceUrl, status } so the caller doesn't need to know
 * which provider it's talking to.
 *
 * Stripe status values are lowercase:
 *   draft | open | paid | uncollectible | void
 */
export async function createAndSendStripeInvoice({ clientName, clientEmail, title, amount, description, invoiceNumber, secretKey }) {
  const stripe = getStripe(secretKey);

  if (!clientEmail) {
    throw new Error('clientEmail is required to send a Stripe invoice');
  }

  // Step 1 — find-or-create a Customer keyed by email.
  // Stripe allows duplicate customers with the same email, so we search first
  // to keep the CRM's customer list tidy in the Stripe dashboard.
  let customerId;
  try {
    const search = await stripe.customers.search({
      query: `email:"${clientEmail.replace(/"/g, '\\"')}"`,
      limit: 1,
    });
    if (search.data.length > 0) {
      customerId = search.data[0].id;
    }
  } catch {
    // Search API isn't available on all keys — fall through to create.
  }
  if (!customerId) {
    const customer = await stripe.customers.create({
      email: clientEmail,
      name: clientName || undefined,
    });
    customerId = customer.id;
  }

  // Step 2 — draft the invoice FIRST (empty). We attach the line item to
  // this specific invoice next, otherwise a floating invoice item stays
  // orphaned and Stripe finalizes an empty $0 invoice (which it auto-marks
  // as PAID, since there's nothing to pay).
  const draftPayload = {
    customer: customerId,
    collection_method: 'send_invoice',
    days_until_due: 7,
    description: description || undefined,
  };
  // Use the CRM invoice number so both dashboards match. Stripe requires
  // this to be unique across the account, which our INV-<ts>-<rnd> already is.
  if (invoiceNumber) draftPayload.number = invoiceNumber;

  const draft = await stripe.invoices.create(draftPayload);

  // Step 3 — create the invoice item and attach it to *this* draft invoice.
  const amountCents = Math.round(parseFloat(amount) * 100);
  await stripe.invoiceItems.create({
    customer: customerId,
    invoice: draft.id,      // ← critical: pin item to this invoice
    amount: amountCents,
    currency: 'usd',
    description: title + (description ? ` — ${description}` : ''),
  });

  // Step 4 — finalize + send. finalizeInvoice makes it un-editable and
  // returns a hosted_invoice_url the client can pay from.
  const finalized = await stripe.invoices.finalizeInvoice(draft.id);
  try {
    await stripe.invoices.sendInvoice(finalized.id);
  } catch (e) {
    // Sending can fail (e.g. email bounces). The invoice still exists and
    // is payable from the hosted URL, so we don't abort here.
    console.error('Stripe sendInvoice failed:', e?.message);
  }

  return {
    invoiceId: finalized.id,
    invoiceUrl: finalized.hosted_invoice_url || null,
    status: finalized.status || 'open',
  };
}

/**
 * Fetch the current status + hosted URL for a Stripe invoice.
 * Returns { status, invoiceUrl, paidAt } to match getPaypalInvoiceStatus.
 */
export async function getStripeInvoiceStatus(invoiceId, secretKey) {
  const stripe = getStripe(secretKey);
  const inv = await stripe.invoices.retrieve(invoiceId);
  return {
    status: inv.status || 'draft',
    invoiceUrl: inv.hosted_invoice_url || null,
    paidAt: inv.status_transitions?.paid_at
      ? new Date(inv.status_transitions.paid_at * 1000)
      : null,
  };
}

/**
 * Void a Stripe invoice (used when the CRM invoice is deleted).
 * Only OPEN invoices can be voided; DRAFT invoices are deleted; PAID
 * ones must be refunded separately. This helper handles the first two.
 */
export async function cancelStripeInvoice(invoiceId, secretKey) {
  const stripe = getStripe(secretKey);
  try {
    const inv = await stripe.invoices.retrieve(invoiceId);
    if (inv.status === 'draft') {
      await stripe.invoices.del(invoiceId);
    } else if (inv.status === 'open') {
      await stripe.invoices.voidInvoice(invoiceId);
    }
    // paid / uncollectible / void → no-op
  } catch (e) {
    console.error('cancelStripeInvoice failed:', e?.message);
  }
}

/**
 * Gets the actual Stripe processing fee and net amount for a paid invoice.
 * Returns { fee, netAmount } — both as numbers. Returns null if unavailable
 * (e.g. invoice not yet paid, or no charge attached).
 */
export async function getStripeInvoiceFee(invoiceId, secretKey) {
  const stripe = getStripe(secretKey);
  try {
    const inv = await stripe.invoices.retrieve(invoiceId, {
      expand: ['charge.balance_transaction'],
    });
    const charge = inv.charge;
    if (!charge || typeof charge === 'string') return null;
    const bt = charge.balance_transaction;
    if (!bt || typeof bt === 'string') return null;

    // Stripe amounts are in the smallest currency unit (cents for USD).
    const fee = (bt.fee || 0) / 100;
    const netAmount = (bt.net || 0) / 100;
    return { fee, netAmount };
  } catch (e) {
    console.error('getStripeInvoiceFee failed:', e?.message);
    return null;
  }
}

// ─── Payment links ──────────────────────────────────────────────────────────
//
// Used by affiliated accounts. A payment link is not an invoice: there is no
// customer record and nothing is emailed — it is a URL that can be sent
// anywhere and paid by whoever opens it.

/**
 * Creates a Stripe payment link for a single item.
 *
 * Stripe needs a Product and a Price before it will make a link, so all three
 * are created here and their ids returned together.
 *
 * `oneTime` closes the link after the first completed payment. There is no
 * expiry option in Stripe's API, so a closing date is kept on our side and
 * enforced by deactivating the link — see expireAffiliateLinks().
 */
export async function createStripePaymentLink({
  service, description, amount, currency = 'usd', oneTime = true,
  clientName, clientEmail, metadata = {}, secretKey,
}) {
  const stripe = getStripe(secretKey);

  const product = await stripe.products.create({
    name: service,
    description: description || undefined,
  });

  const price = await stripe.prices.create({
    product: product.id,
    unit_amount: Math.round(parseFloat(amount) * 100),
    currency: String(currency).toLowerCase(),
  });

  const payload = {
    line_items: [{ price: price.id, quantity: 1 }],
    // Carried into every checkout session, so a payment can be traced back to
    // the CRM record and the person who raised it.
    metadata: {
      ...metadata,
      clientName: clientName || '',
      clientEmail: clientEmail || '',
    },
  };
  if (oneTime) {
    payload.restrictions = { completed_sessions: { limit: 1 } };
  }

  const link = await stripe.paymentLinks.create(payload);

  // Stripe has no field for the customer's email on a link, but it honours
  // prefilled_email in the query string — one less thing for them to type.
  const url = clientEmail
    ? `${link.url}?prefilled_email=${encodeURIComponent(clientEmail)}`
    : link.url;

  return {
    paymentLinkId: link.id,
    url,
    priceId: price.id,
    productId: product.id,
  };
}

/**
 * What a payment link has actually collected.
 *
 * Checkout sessions are the only record of a payment against a link, so they
 * are listed and the completed ones added up. Returns amounts in major units
 * (dollars, not cents) to match everything else in the CRM.
 */
export async function getPaymentLinkTotals(paymentLinkId, secretKey) {
  const stripe = getStripe(secretKey);
  let paidCount = 0;
  let paidAmount = 0;

  // Auto-pagination: a reusable link can have more sessions than one page.
  for await (const session of stripe.checkout.sessions.list({
    payment_link: paymentLinkId,
    limit: 100,
  })) {
    if (session.payment_status === 'paid' || session.payment_status === 'no_payment_required') {
      paidCount += 1;
      paidAmount += (session.amount_total || 0) / 100;
    }
  }

  return { paidCount, paidAmount };
}

/**
 * The first completed payment against a payment link, with its fee.
 *
 * A payment link has no status of its own — it is either open or closed — so
 * the only evidence that it was paid is a completed checkout session. This
 * returns the earliest one, since a link raised for a single invoice is paid
 * once, and that payment is the one the invoice should record.
 *
 * Returns null when nothing has been paid yet. Amounts are in major units.
 */
export async function getStripePaymentLinkPayment(paymentLinkId, secretKey) {
  // Without an id, listing sessions returns every session on the account —
  // and the first paid one would be read as payment of whatever we were asked
  // about. Refuse rather than answer from somebody else's money.
  if (!paymentLinkId) return null;

  const stripe = getStripe(secretKey);

  let earliest = null;
  for await (const session of stripe.checkout.sessions.list({
    payment_link: paymentLinkId,
    limit: 100,
    expand: ['data.payment_intent'],
  })) {
    if (session.payment_status !== 'paid' && session.payment_status !== 'no_payment_required') continue;
    if (!earliest || (session.created || 0) < (earliest.created || 0)) earliest = session;
  }

  if (!earliest) return null;

  const paidAt = new Date((earliest.created || Math.floor(Date.now() / 1000)) * 1000);
  const amount = (earliest.amount_total || 0) / 100;

  // The fee lives on the balance transaction behind the charge. Expanding that
  // far in a list call is fragile, so it is fetched separately and treated as
  // optional — a missing fee must never stop a payment being recorded.
  let fee = null;
  let netAmount = null;
  try {
    const intent = earliest.payment_intent;
    const chargeId = typeof intent === 'object' ? intent?.latest_charge : null;
    if (chargeId) {
      const charge = await stripe.charges.retrieve(
        typeof chargeId === 'string' ? chargeId : chargeId.id,
        { expand: ['balance_transaction'] },
      );
      const bt = charge?.balance_transaction;
      if (bt && typeof bt !== 'string') {
        fee = (bt.fee || 0) / 100;
        netAmount = (bt.net || 0) / 100;
      }
    }
  } catch (e) {
    console.error('getStripePaymentLinkPayment fee lookup failed:', e?.message);
  }

  return {
    sessionId: earliest.id,
    paidAt,
    amount,
    fee,
    netAmount,
    currency: earliest.currency || 'usd',
  };
}

/** Stops a payment link accepting further payments. Existing ones are kept. */
export async function deactivateStripePaymentLink(paymentLinkId, secretKey) {
  const stripe = getStripe(secretKey);
  try {
    await stripe.paymentLinks.update(paymentLinkId, { active: false });
  } catch (e) {
    // A link that is already gone or already inactive is not a failure.
    console.error('deactivateStripePaymentLink failed:', e?.message);
  }
}
