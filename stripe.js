'use strict';

/**
 * Stripe Checkout, over the plain REST API.
 *
 * No stripe npm package: the app runs on Node's standard library alone (see
 * micro-http.js for why), and the two calls needed here are small enough to
 * write out. Stripe takes form-encoded bodies, hence URLSearchParams.
 *
 * The secret key lives in .env and is only ever read here, server-side. No key
 * material is sent to the browser — the client gets a Checkout URL and nothing
 * else.
 */

require('./env');

const crypto = require('crypto');

const API = 'https://api.stripe.com/v1';
const KEY = (process.env.STRIPE_SECRET_KEY || '').trim();
const PUBLISHABLE = (process.env.STRIPE_PUBLISHABLE_KEY || '').trim();

function isConfigured() {
  return Boolean(KEY);
}

/** Safe for the browser: it identifies the account, it cannot charge. */
function publishableKey() {
  return PUBLISHABLE;
}

async function request(path, { method = 'GET', form, idempotencyKey } = {}) {
  if (!KEY) throw new Error('Stripe is not configured.');

  const headers = {
    Authorization: `Bearer ${KEY}`,
    'Content-Type': 'application/x-www-form-urlencoded',
  };
  if (idempotencyKey) {
    // Stripe rejects a reused key whose body differs. Fold a hash of the body
    // into the key so a genuine retry still dedupes, but a changed request
    // (new amount, different config) gets its own.
    const fingerprint = crypto.createHash('sha256').update(form ? form.toString() : '').digest('hex').slice(0, 12);
    headers['Idempotency-Key'] = `${idempotencyKey}-${fingerprint}`;
  }

  const res = await fetch(`${API}${path}`, {
    method,
    headers,
    body: form ? form.toString() : undefined,
  });

  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (!res.ok) {
    const err = new Error(data?.error?.message || `Stripe request failed (${res.status})`);
    err.status = 502;
    err.stripe = data?.error;
    throw err;
  }
  return data;
}

/**
 * A hosted Checkout session for the deposit.
 *
 * `successUrl` must contain the literal {CHECKOUT_SESSION_ID}; Stripe swaps it
 * for the real id so the return page can verify payment server-side.
 */
async function createDepositCheckout({
  amountCents,
  serviceName,
  bookingId,
  bookingCode,
  email,
  successUrl,
  cancelUrl,
  returnUrl,
  embedded = false,
  idempotencyKey,
}) {
  const form = new URLSearchParams();
  form.set('mode', 'payment');
  form.set('client_reference_id', String(bookingId));

  if (embedded) {
    // Embedded Checkout renders in the page instead of redirecting, so it
    // takes a return_url rather than success/cancel URLs. 'if_required' lets
    // wallets that must redirect do so; plain cards complete inline.
    form.set('ui_mode', 'embedded_page');
    form.set('return_url', returnUrl);
    form.set('redirect_on_completion', 'always');
  } else {
    form.set('success_url', successUrl);
    form.set('cancel_url', cancelUrl);
  }

  form.set('line_items[0][quantity]', '1');
  form.set('line_items[0][price_data][currency]', 'usd');
  form.set('line_items[0][price_data][unit_amount]', String(amountCents));
  form.set(
    'line_items[0][price_data][product_data][name]',
    `GroomRoom deposit — ${serviceName}`
  );
  form.set(
    'line_items[0][price_data][product_data][description]',
    `Holds your appointment${bookingCode ? ` (${bookingCode})` : ''}. Comes off the bill on the day.`
  );

  form.set('metadata[booking_id]', String(bookingId));
  if (bookingCode) form.set('metadata[booking_code]', bookingCode);
  form.set('payment_intent_data[metadata][booking_id]', String(bookingId));
  if (bookingCode) form.set('payment_intent_data[metadata][booking_code]', bookingCode);

  if (email) form.set('customer_email', email);

  return request('/checkout/sessions', { method: 'POST', form, idempotencyKey });
}

async function retrieveSession(sessionId) {
  if (!/^cs_(test|live)_[A-Za-z0-9]+$/.test(String(sessionId))) {
    const err = new Error('That payment reference looks wrong.');
    err.status = 400;
    throw err;
  }
  return request(`/checkout/sessions/${encodeURIComponent(sessionId)}`);
}

module.exports = {
  isConfigured,
  publishableKey,
  createDepositCheckout,
  retrieveSession,
};
