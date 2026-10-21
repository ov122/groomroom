'use strict';

/**
 * Authentication against Supabase Auth (GoTrue).
 *
 * The browser never holds a Supabase key. It talks to these routes, which call
 * GoTrue with the service key, then hand the browser a signed, HttpOnly session
 * cookie. That keeps the secret key server-side and means the front end needs no
 * Supabase library at all.
 *
 * Sign-in options:
 *   email  — 6-digit code (no password, no redirect URL to allowlist)
 *   google — OAuth, enabled later; the button appears once the provider is on
 */

require('./env');

const crypto = require('crypto');

const BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SERVICE_KEY || '';
const SECRET = process.env.SESSION_SECRET || '';
const OWNER_EMAILS = String(process.env.OWNER_EMAIL || '')
  .split(',')
  .map((s) => s.trim().toLowerCase())
  .filter(Boolean);

const COOKIE = 'gr_session';
const MAX_AGE = 7 * 24 * 3600; // seconds

if (!SECRET && BASE && KEY) {
  console.warn('[auth] SESSION_SECRET is not set — sessions will not survive a restart.');
}

// ------------------------------------------------------------------ cookies

function b64url(buf) {
  return Buffer.from(buf).toString('base64url');
}

function sign(payload) {
  const body = b64url(JSON.stringify(payload));
  const mac = crypto.createHmac('sha256', SECRET || 'insecure-dev-secret').update(body).digest('base64url');
  return `${body}.${mac}`;
}

function verifyCookie(value) {
  if (!value || typeof value !== 'string') return null;
  const idx = value.lastIndexOf('.');
  if (idx === -1) return null;
  const body = value.slice(0, idx);
  const mac = value.slice(idx + 1);
  const expected = crypto.createHmac('sha256', SECRET || 'insecure-dev-secret').update(body).digest('base64url');
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch (_) {
    return null;
  }
}

function readCookies(req) {
  const header = req.headers.cookie || '';
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i === -1) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function isSecure(req) {
  return req.secure || String(req.headers['x-forwarded-proto'] || '').split(',')[0] === 'https';
}

function setSession(res, req, session) {
  const value = sign({ ...session, exp: Math.floor(Date.now() / 1000) + MAX_AGE });
  const bits = [
    `${COOKIE}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${MAX_AGE}`,
  ];
  if (isSecure(req)) bits.push('Secure');
  res.append('Set-Cookie', bits.join('; '));
}

function clearSession(res, req) {
  const bits = [`${COOKIE}=`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
  if (isSecure(req)) bits.push('Secure');
  res.append('Set-Cookie', bits.join('; '));
}

/** Attaches req.session (or null) on every request. */
function middleware() {
  return (req, res, next) => {
    req.session = verifyCookie(readCookies(req)[COOKIE]);
    next();
  };
}

// ------------------------------------------------------------------- gotrue

class AuthError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function goTrue(path, { method = 'POST', body, token } = {}) {
  const headers = { apikey: KEY };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  } else {
    headers.Authorization = `Bearer ${KEY}`;
  }
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${BASE}/auth/v1${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch (_) {
      data = { message: text };
    }
  }

  if (!res.ok) {
    const raw = data?.msg || data?.message || data?.error_description || `Auth error (${res.status})`;
    let friendly = raw;
    if (res.status === 429 || /rate limit/i.test(raw)) {
      friendly = 'Too many sign-in emails. Supabase allows only a few per hour on the built-in mailer — wait a bit, or add your own SMTP.';
    } else if (/invalid.*token|token.*(invalid|expired)/i.test(raw)) {
      friendly = 'That code is wrong or has expired. Ask for a new one.';
    } else if (/email address .* is invalid/i.test(raw)) {
      friendly = 'That email address looks invalid.';
    }
    throw new AuthError(res.status === 429 ? 429 : res.status >= 500 ? 502 : 400, friendly);
  }
  return data;
}

/** Mint a sign-in code without sending an email (admin API, no mailer limit). */
async function adminGenerateCode(email) {
  const data = await goTrue('/admin/generate_link', { body: { type: 'magiclink', email } });
  return data.email_otp;
}

async function sendOtp(email) {
  return goTrue('/otp', {
    body: { email, create_user: true, gotrue_meta_security: {} },
  });
}

/** Exchange a 6-digit code for a session. */
async function verifyOtp(email, token) {
  return goTrue('/verify', { body: { type: 'email', email, token } });
}

/** Verify an access token minted by the OAuth flow and return its user. */
async function userFromToken(accessToken) {
  return goTrue('/user', { method: 'GET', token: accessToken });
}

/** Which external providers are switched on in the project. */
let settingsCache = { at: 0, external: {} };
async function providers() {
  if (Date.now() - settingsCache.at < 5 * 60 * 1000) return settingsCache.external;
  try {
    const res = await fetch(`${BASE}/auth/v1/settings`, { headers: { apikey: KEY } });
    if (!res.ok) throw new Error(String(res.status));
    const data = await res.json();
    settingsCache = { at: Date.now(), external: data.external || {} };
    return settingsCache.external;
  } catch (_) {
    return settingsCache.external;
  }
}

/**
 * URL that starts the Google handshake. Returns null when the provider is off
 * or no publishable key is configured (the secret key must never travel in a
 * URL the browser can see or a proxy can log).
 */
async function googleAuthorizeUrl(origin) {
  const external = await providers();
  if (!external.google) return null;
  const publishable = process.env.SUPABASE_PUBLISHABLE_KEY || '';
  if (!publishable) return null;
  const redirect = `${origin}/auth-callback.html`;
  const params = new URLSearchParams({
    provider: 'google',
    redirect_to: redirect,
    apikey: publishable,
  });
  return `${BASE}/auth/v1/authorize?${params.toString()}`;
}

// --------------------------------------------------------------------- roles

function roleFor(email) {
  if (!email) return 'customer';
  return OWNER_EMAILS.includes(String(email).toLowerCase()) ? 'owner' : 'customer';
}

module.exports = {
  middleware,
  setSession,
  clearSession,
  sendOtp,
  adminGenerateCode,
  verifyOtp,
  userFromToken,
  providers,
  googleAuthorizeUrl,
  roleFor,
  OWNER_EMAILS,
  AuthError,
  COOKIE,
};
