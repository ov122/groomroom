'use strict';

/**
 * Twilio SMS, over the plain REST API.
 *
 * No twilio npm package — same reasoning as stripe.js: the app runs on Node's
 * standard library alone. Sending a message is one authenticated form POST, so
 * it is written out here instead of adding a dependency.
 *
 * Credentials are read from .env and never leave the server.
 * If TWILIO_FROM is missing the app stays in "logged" mode: texts are stored
 * in the messages table but nothing is sent, so the demo never breaks.
 */

require('./env');

const SID = (process.env.TWILIO_ACCOUNT_SID || '').trim();
const TOKEN = (process.env.TWILIO_AUTH_TOKEN || '').trim();
const FROM = (process.env.TWILIO_FROM || '').trim();
const DEFAULT_COUNTRY = (process.env.TWILIO_DEFAULT_COUNTRY || 'US').toUpperCase();

const BASE = 'https://api.twilio.com/2010-04-01';

function isConfigured() {
  return Boolean(SID && TOKEN);
}

// A sender can be configured, or simply be the first SMS-capable number on the
// account. Discovered once and cached, so buying a number in the console makes
// texting start working without a code change.
let senderCache = { value: null, at: 0 };
const SENDER_TTL = 5 * 60 * 1000;

async function resolveSender({ refresh = false } = {}) {
  if (FROM) return FROM;
  if (!SID || !TOKEN) return null;
  if (!refresh && senderCache.value && Date.now() - senderCache.at < SENDER_TTL) return senderCache.value;

  try {
    const auth = Buffer.from(`${SID}:${TOKEN}`).toString('base64');
    const res = await fetch(`${BASE}/Accounts/${encodeURIComponent(SID)}/IncomingPhoneNumbers.json`, {
      headers: { Authorization: `Basic ${auth}` },
    });
    const data = await res.json();
    const usable = (data.incoming_phone_numbers || []).find((n) => n.capabilities && n.capabilities.sms);
    senderCache = { value: usable ? usable.phone_number : null, at: Date.now() };
  } catch {
    senderCache = { value: null, at: Date.now() };
  }
  return senderCache.value;
}

/** What the app and the UI need to know. */
async function status() {
  if (!isConfigured()) return { mode: 'logged', from: null };
  const from = await resolveSender();
  return { mode: from ? 'twilio' : 'logged', from };
}

/**
 * Turn whatever the customer typed into E.164.
 *
 * Accepts "+91 97456 13089", "9745613089" (default country), "555-0142"
 * (demo numbers, which will fail at Twilio — correctly, they are not real).
 */
function toE164(raw, country = DEFAULT_COUNTRY) {
  const input = String(raw || '').trim();
  if (!input) return null;

  const digits = input.replace(/[^\d+]/g, '');
  if (digits.startsWith('+')) return '+' + digits.slice(1).replace(/\D/g, '');
  if (digits.startsWith('00')) return '+' + digits.slice(2);

  const d = digits.replace(/\D/g, '');
  const dial = { US: '1', CA: '1', IN: '91', GB: '44', AU: '61', AE: '971' }[country] || '1';

  // Already carries the country code.
  if (d.startsWith(dial) && d.length > 10) return '+' + d;
  if (d.length === 10) return '+' + dial + d;
  if (d.length === 11 && d.startsWith('0')) return '+' + dial + d.slice(1);
  return '+' + d;
}

async function send({ to, body }) {
  if (!isConfigured()) {
    const err = new Error('Twilio is not configured (set TWILIO_ACCOUNT_SID / AUTH_TOKEN).');
    err.code = 'not_configured';
    throw err;
  }

  const from = (await resolveSender({ refresh: true })) || '';
  if (!from) {
    const err = new Error('No Twilio number to send from. Buy one, or set TWILIO_FROM.');
    err.code = 'no_sender';
    throw err;
  }

  const e164 = toE164(to);
  if (!e164 || e164.length < 8) {
    const err = new Error(`That phone number does not look real: ${to}`);
    err.code = 'invalid_to';
    throw err;
  }

  const form = new URLSearchParams();
  form.set('To', e164);
  form.set('From', from);
  form.set('Body', body);

  const auth = Buffer.from(`${SID}:${TOKEN}`).toString('base64');
  const res = await fetch(`${BASE}/Accounts/${encodeURIComponent(SID)}/Messages.json`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${auth}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: form.toString(),
  });

  const data = await res.json().catch(() => null);

  if (!res.ok) {
    const err = new Error(twilioMessage(data) || `Twilio rejected the message (${res.status})`);
    err.status = 502;
    err.twilio = data;
    throw err;
  }

  return {
    sid: data.sid,
    status: data.status,
    to: data.to,
    from: data.from,
    segments: Number(data.num_segments || 1),
  };
}

/** Twilio's codes are opaque; these four cover every real problem here. */
function twilioMessage(data) {
  const code = data && data.code;
  const map = {
    21211: 'That destination number is not valid.',
    21606: 'The From number is not a Twilio number on this account.',
    21608: 'Trial account: that number has not been verified in Twilio.',
    21610: 'That person replied STOP, so Twilio will not message them.',
  };
  if (map[code]) return map[code];
  return data && data.message ? data.message : null;
}

async function account() {
  if (!SID || !TOKEN) throw new Error('Twilio is not configured.');
  const auth = Buffer.from(`${SID}:${TOKEN}`).toString('base64');
  const res = await fetch(`${BASE}/Accounts/${encodeURIComponent(SID)}.json`, {
    headers: { Authorization: `Basic ${auth}` },
  });
  return res.json();
}

module.exports = { isConfigured, status, resolveSender, send, toE164, account, from: FROM };
