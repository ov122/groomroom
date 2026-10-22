'use strict';

// Salon opening hours are interpreted in this timezone. Override with SALON_TZ.
process.env.TZ = process.env.SALON_TZ || 'Asia/Kolkata';

require('./env');

const path = require('path');
const crypto = require('crypto');
const express = require('./micro-http');

const store = require('./store');
const auth = require('./auth');
const { nowIso, todayStr, addDays, isDateStr, startOfWeek } = require('./dates');
const cfg = require('./services');
const avail = require('./availability');
const stripe = require('./stripe');
const sms = require('./sms');

const app = express();
const PORT = process.env.PORT || 3000;
const OWNER_PIN = process.env.OWNER_PIN || '1234';
const DEPOSIT = cfg.DEPOSIT_CENTS;

app.set('trust proxy', true);
app.use(express.json());
app.use(auth.middleware());
// no-store on HTML/JS/CSS: the login page has changed shape twice during this
// build, and a cached copy silently hides new UI. Cheap to serve, no surprises.
app.use(express.static(path.join(__dirname, 'public'), {
  etag: false,
  maxAge: 0,
  setHeaders(res, filePath) {
    if (/\.(html|js|css)$/i.test(filePath)) {
      res.setHeader('Cache-Control', 'no-store, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
    }
  },
}));

// Every write is logged, so "where did that booking go?" is answerable.
app.use((req, res, next) => {
  if (!req.path.startsWith('/api/') || req.method === 'GET') return next();
  const started = Date.now();
  res.on('finish', () => {
    const ms = Date.now() - started;
    console.log(`[api] ${req.method} ${req.originalUrl} → ${res.statusCode} (${ms}ms)`);
  });
  next();
});

// ---------------------------------------------------------------- helpers

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function phoneKey(value) {
  return String(value || '').replace(/\D/g, '');
}

function prettyDate(dateStr) {
  return new Date(`${dateStr}T12:00:00`).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

function prettyTime(t) {
  const [h, m] = String(t).split(':').map(Number);
  const ampm = h >= 12 ? 'PM' : 'AM';
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${ampm}`;
}

function money(cents) {
  return `$${Math.round(cents / 100)}`;
}

async function makeCode() {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  for (let attempt = 0; attempt < 10; attempt++) {
    let code = 'GR-';
    for (let i = 0; i < 4; i++) code += alphabet[crypto.randomInt(alphabet.length)];
    if (!(await store.bookings.byCode(code))) return code;
  }
  return `GR-${Date.now().toString(36).toUpperCase().slice(-5)}`;
}

function serializeBooking(b) {
  if (!b) return null;
  const until = avail.msUntil(b.date, b.start_time);
  return {
    id: b.id,
    code: b.code,
    service_id: b.service_id,
    service_name: b.service_name,
    price_cents: b.price_cents,
    duration_min: b.duration_min,
    date: b.date,
    start_time: b.start_time,
    end_time: b.end_time,
    status: b.status,
    deposit_cents: b.deposit_cents,
    payment_status: b.payment_status,
    payment_ref: b.payment_ref,
    notes: b.notes,
    source: b.source,
    reminder_sent: Boolean(b.reminder_sent_at),
    can_cancel: b.status === 'confirmed' && until > 0,
    refund_on_cancel: until >= cfg.CANCEL_HOURS * 3600 * 1000,
    dog: { name: b.dog_name, breed: b.dog_breed, size: b.dog_size, notes: b.dog_notes },
    customer: { name: b.customer_name, phone: b.customer_phone, email: b.customer_email },
    created_at: b.created_at,
  };
}

function getBooking(id) {
  return store.bookings.byId(id);
}

async function sendText(bookingRow, body, kind) {
  const phone = bookingRow.customer_phone || bookingRow.phone;

  // Every text is recorded either way; the row is the outbox. A Twilio failure
  // must never take a booking down with it, so errors are logged, not thrown.
  if (sms.isConfigured()) {
    try {
      const sent = await sms.send({ to: phone, body });
      console.log(`[sms] ${kind} → ${sent.to} from ${sent.from} (${sent.status}, ${sent.sid})`);
    } catch (err) {
      if (err.code === 'no_sender' || err.code === 'not_configured') {
        console.log(`[sms] ${kind} → ${phone} (logged only — no Twilio number yet)`);
      } else {
        console.error(`[sms] ${kind} → ${phone} FAILED: ${err.message}`);
      }
    }
  } else {
    console.log(`[sms] ${kind} → ${phone} (logged only — Twilio not configured)`);
  }

  await store.messages.add({ bookingId: bookingRow.id, phone, body, kind });
}

function confirmationText(b) {
  return `GroomRoom: ${b.dog_name}'s ${b.service_name.toLowerCase()} is booked for ${prettyDate(
    b.date
  )} at ${prettyTime(b.start_time)}, with a ${money(b.deposit_cents)} deposit paid. Ref ${b.code}. Need to change it? Call ${cfg.SALON_PHONE}. — Chis`;
}

function reminderText(b) {
  return `GroomRoom reminder: ${b.dog_name}'s ${b.service_name.toLowerCase()} is tomorrow at ${prettyTime(
    b.start_time
  )}. Can't make it? Call ${cfg.SALON_PHONE} so another good dog can have the slot.`;
}

function cancellationText(b, refunded) {
  return `GroomRoom: ${b.dog_name}'s ${b.service_name.toLowerCase()} on ${prettyDate(b.date)} at ${prettyTime(
    b.start_time
  )} is cancelled. ${
    refunded
      ? `Your ${money(b.deposit_cents)} deposit has been refunded.`
      : `The ${money(b.deposit_cents)} deposit is non-refundable inside ${cfg.CANCEL_HOURS} hours.`
  } — Chis`;
}

function upsertCustomer({ name, phone, email }) {
  return store.customers.upsert({ name, phone, phoneKey: phoneKey(phone), email });
}

function upsertDog(customerId, { name, breed, size, notes }) {
  return store.dogs.upsert(customerId, { name, breed, size, notes });
}

function validateSlotInput(body) {
  const svc = cfg.SERVICE_BY_ID[body.service_id];
  if (!svc) throw httpError(400, 'Choose a service.');

  const date = body.date;
  if (!isDateStr(date)) throw httpError(400, 'Choose a date.');

  const today = todayStr();
  if (date < today) throw httpError(400, 'That date has already passed.');
  if (date > addDays(today, 60)) throw httpError(400, 'Bookings are open up to 60 days ahead.');
  if (!avail.isOpen(date)) throw httpError(409, 'GroomRoom is closed that day.');

  const start = String(body.start || '');
  if (!/^\d{2}:\d{2}$/.test(start)) throw httpError(400, 'Choose a time.');

  const startMin = avail.toMin(start);
  if (startMin % cfg.SLOT_STEP !== 0) throw httpError(400, 'Choose a time on the half hour.');
  if (startMin < cfg.OPEN_MIN || startMin + svc.duration > cfg.CLOSE_MIN) {
    throw httpError(400, 'That time is outside opening hours.');
  }

  const msUntil = avail.msUntil(date, start);
  if (msUntil < 0) throw httpError(409, 'That time has already passed.');
  if (msUntil < cfg.LEAD_MIN * 60 * 1000) {
    throw httpError(409, 'That time is too soon — pick a later slot.');
  }

  return { svc, date, start, startMin };
}

async function insertBooking({ customerId, dogId, svc, date, start, startMin, status, paymentStatus, source, notes, code }) {
  const endMin = startMin + svc.duration;
  const appointment = avail.appointmentDate(date, start);
  const reminderDue = new Date(appointment.getTime() - 24 * 3600 * 1000);
  const deposit = Math.min(DEPOSIT, svc.price_cents);

  return store.bookings.create({
    code: code || (await makeCode()),
    customer_id: customerId,
    dog_id: dogId,
    service_id: svc.id,
    service_name: svc.name,
    price_cents: svc.price_cents,
    duration_min: svc.duration,
    date,
    start_time: start,
    end_time: avail.toTime(endMin),
    start_min: startMin,
    end_min: endMin,
    status,
    deposit_cents: deposit,
    payment_status: paymentStatus,
    payment_ref: null,
    hold_expires_at: status === 'pending' ? new Date(Date.now() + cfg.HOLD_MIN * 60000).toISOString() : null,
    reminder_due_at: reminderDue.toISOString(),
    reminder_sent_at: null,
    notes: notes || null,
    source: source || 'online',
  });
}

// ------------------------------------------------------------------ accounts

// Cheap in-memory guard so a script can't spray sign-in emails.
const otpHits = new Map();
function otpAllowed(key) {
  const now = Date.now();
  const entry = otpHits.get(key);
  if (!entry || now > entry.reset) {
    otpHits.set(key, { n: 1, reset: now + 15 * 60 * 1000 });
    return true;
  }
  entry.n += 1;
  return entry.n <= 5;
}

function requestOrigin(req) {
  return `${req.protocol}://${req.get('host')}`;
}

async function customerForSession(session) {
  if (!session) return null;
  const byUser = await store.customers.byUserId(session.uid);
  if (byUser) return byUser;
  const byEmail = await store.customers.byEmail(session.email);
  if (byEmail) {
    await store.customers.linkUser(byEmail.id, session.uid);
    return byEmail;
  }
  return null;
}

app.post('/api/auth/otp', async (req, res, next) => {
  try {
    const email = String((req.body || {}).email || '').trim().toLowerCase();
    if (!/^\S+@\S+\.\S+$/.test(email)) throw httpError(400, 'Enter a valid email address.');
    if (!otpAllowed(email)) {
      throw httpError(429, 'Too many codes requested for that address. Try again in a few minutes.');
    }
    await auth.sendOtp(email);
    res.json({ sent: true, email });
  } catch (err) {
    next(err);
  }
});

// Demo helper: hands the code straight back instead of emailing it, so the app
// is usable when the built-in mailer is rate-limited. Off unless DEMO_LOGIN=1
// is set in .env — never enable this on a public deployment.
app.post('/api/auth/demo-code', async (req, res, next) => {
  try {
    if (process.env.DEMO_LOGIN !== '1') throw httpError(404, 'Not available.');

    const email = String((req.body || {}).email || '').trim().toLowerCase();
    if (!/^\S+@\S+\.\S+$/.test(email)) throw httpError(400, 'Enter a valid email address.');

    const code = await auth.adminGenerateCode(email);
    res.json({ code, email });
  } catch (err) {
    next(err);
  }
});

app.post('/api/auth/verify', async (req, res, next) => {
  try {
    const email = String((req.body || {}).email || '').trim().toLowerCase();
    const token = String((req.body || {}).token || '').replace(/\D/g, '');
    if (!email || token.length < 6) throw httpError(400, 'Enter the six-digit code from the email.');

    const data = await auth.verifyOtp(email, token);
    const user = data.user || {};
    const role = auth.roleFor(user.email || email);

    auth.setSession(res, req, { uid: user.id, email: user.email || email, role });
    res.json({ ok: true, user: { id: user.id, email: user.email || email }, role });
  } catch (err) {
    next(err);
  }
});

// Used by the Google callback page: the tokens arrive in the URL fragment,
// which only the browser can read, so the page posts them here to be verified.
app.post('/api/auth/session', async (req, res, next) => {
  try {
    const accessToken = String((req.body || {}).access_token || '');
    if (!accessToken) throw httpError(400, 'Missing token.');

    const user = await auth.userFromToken(accessToken);
    if (!user || !user.id) throw httpError(401, 'That sign-in could not be verified.');

    const role = auth.roleFor(user.email);
    auth.setSession(res, req, { uid: user.id, email: user.email, role });
    res.json({ ok: true, user: { id: user.id, email: user.email }, role });
  } catch (err) {
    next(err);
  }
});

app.post('/api/auth/logout', (req, res) => {
  auth.clearSession(res, req);
  res.json({ ok: true });
});

app.get('/api/auth/me', async (req, res, next) => {
  try {
    const demoLogin = process.env.DEMO_LOGIN === '1';
    if (!req.session) {
      return res.json({ signedIn: false, role: null, providers: await auth.providers(), demo_login: demoLogin });
    }
    const customer = await customerForSession(req.session);
    res.json({
      signedIn: true,
      user: { id: req.session.uid, email: req.session.email },
      role: req.session.role,
      customer: customer
        ? { id: customer.id, name: customer.name, phone: customer.phone, email: customer.email }
        : null,
      providers: await auth.providers(),
      demo_login: demoLogin,
    });
  } catch (err) {
    next(err);
  }
});

app.get('/api/auth/google', async (req, res, next) => {
  try {
    const url = await auth.googleAuthorizeUrl(requestOrigin(req));
    if (!url) {
      return res.status(501).json({
        error:
          'Google sign-in is not switched on yet. Enable it in Supabase → Authentication → Providers → Google, and set SUPABASE_PUBLISHABLE_KEY.',
      });
    }
    res.redirect(url);
  } catch (err) {
    next(err);
  }
});

app.get('/api/health', async (req, res, next) => {
  try {
    const [customers, bookings] = await Promise.all([
      store.customers.listAll(),
      store.bookings.listAll(),
    ]);
    const newest = bookings
      .slice()
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];

    res.json({
      ok: true,
      data_source: store.driver,
      project: store.driver === 'supabase' ? process.env.SUPABASE_URL : 'local file',
      timezone: process.env.TZ,
      today: todayStr(),
      counts: { customers: customers.length, bookings: bookings.length },
      newest_booking: newest
        ? { code: newest.code, date: newest.date, start: newest.start_time, created_at: newest.created_at }
        : null,
    });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------- public API

app.get('/api/services', async (req, res) => {
  res.json({
    services: cfg.SERVICES,
    deposit_cents: DEPOSIT,
    salon_phone: cfg.SALON_PHONE,
    hours: { open: avail.toTime(cfg.OPEN_MIN), close: avail.toTime(cfg.CLOSE_MIN) },
    cancel_hours: cfg.CANCEL_HOURS,
    payments: stripe.isConfigured() ? 'stripe' : 'mock',
    stripe_key: stripe.publishableKey() || null,   // publishable: safe in the browser
    demo: { payments: stripe.isConfigured() ? 'stripe' : 'mock', sms: (await sms.status()).mode },
  });
});

app.get('/api/availability', async (req, res, next) => {
  try {
    const svc = cfg.SERVICE_BY_ID[req.query.service_id];
    if (!svc) throw httpError(400, 'Choose a service.');
    const date = req.query.date;
    if (!isDateStr(date)) throw httpError(400, 'Choose a date.');
    const today = todayStr();
    if (date < today || date > addDays(today, 60)) {
      return res.json({ date, open: false, reason: 'outside-window', slots: [] });
    }
    const open = avail.isOpen(date);
    res.json({
      date,
      open,
      reason: open ? null : 'closed',
      slots: open ? await avail.availableSlots(date, svc) : [],
    });
  } catch (err) {
    next(err);
  }
});

app.post('/api/bookings/hold', async (req, res, next) => {
  try {
    const body = req.body || {};
    const { svc, date, start, startMin } = validateSlotInput(body);

    const customer = body.customer || {};
    const dog = body.dog || {};
    const name = String(customer.name || '').trim();
    const phone = String(customer.phone || '').trim();
    const email = String(customer.email || '').trim();
    const dogName = String(dog.name || '').trim();

    if (name.length < 2) throw httpError(400, 'Please enter your name.');
    const key = phoneKey(phone);
    if (key.length < 7 || key.length > 15) throw httpError(400, 'Please enter a valid phone number.');
    if (email && !/^\S+@\S+\.\S+$/.test(email)) throw httpError(400, 'That email address looks off.');
    if (!dogName) throw httpError(400, "Please enter your dog's name.");
    const size = ['Small', 'Medium', 'Large'].includes(dog.size) ? dog.size : null;

    // If this customer went back and forth in checkout, drop their own old unpaid holds first.
    const prior = await store.customers.byPhoneKey(key);
    if (prior) await store.bookings.expireHoldsForCustomer(prior.id);

    if (!(await avail.isFree(date, startMin, svc.duration))) {
      throw httpError(409, 'That slot was just taken. Pick another time.');
    }

    const c = await upsertCustomer({ name, phone, email });
    const dogRow = await upsertDog(c.id, { name: dogName, breed: dog.breed, size, notes: dog.notes });
    const booking = await insertBooking({
      customerId: c.id,
      dogId: dogRow.id,
      svc,
      date,
      start,
      startMin,
      status: 'pending',
      paymentStatus: 'unpaid',
      source: 'online',
      notes: String(body.notes || '').trim() || null,
    });

    // Belt and braces: if a simultaneous request slipped past the check above,
    // the later of the two rows gives way rather than both holding the slot.
    const day = await avail.activeBookings(date);
    const others = day.filter((r) => r.id !== booking.id);
    if (avail.slotBlocked(date, startMin, svc.duration, others)) {
      await store.bookings.update(booking.id, { status: 'expired' });
      throw httpError(409, 'That slot was just taken. Pick another time.');
    }

    res.status(201).json({
      booking: serializeBooking(booking),
      hold_minutes: cfg.HOLD_MIN,
      hold_expires_at: booking.hold_expires_at,
    });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------- stripe

// Start a hosted Checkout for the deposit. Returns a URL to redirect to; no
// key material, no card data, nothing sensitive crosses to the browser.
app.post('/api/bookings/:id/checkout', async (req, res, next) => {
  try {
    if (!stripe.isConfigured()) throw httpError(503, 'Card payments are not configured.');

    const id = Number(req.params.id);
    const booking = await getBooking(id);
    if (!booking) throw httpError(404, 'Booking not found.');
    if (booking.status === 'confirmed') throw httpError(409, 'This booking is already paid.');
    if (booking.status !== 'pending') throw httpError(409, 'This slot is no longer held. Please pick a time again.');

    // Stripe needs time on its own page; give the hold 30 minutes from now.
    const held = await store.bookings.extendHold(id, 30);
    if (!held) throw httpError(409, 'This slot is no longer held. Please pick a time again.');

    const amount = Math.min(DEPOSIT, held.price_cents);
    const origin = requestOrigin(req);

    const embedded = Boolean((req.body || {}).embedded) && Boolean(stripe.publishableKey());

    const session = await stripe.createDepositCheckout({
      amountCents: amount,
      serviceName: held.service_name,
      bookingId: id,
      bookingCode: held.code,
      email: held.customer_email || undefined,
      successUrl: `${origin}/pay-return.html?booking=${id}&session_id={CHECKOUT_SESSION_ID}`,
      cancelUrl: `${origin}/?checkout=cancelled&booking=${id}#book`,
      returnUrl: `${origin}/pay-return.html?booking=${id}&session_id={CHECKOUT_SESSION_ID}`,
      embedded,
      idempotencyKey: `hold-${id}-${held.code}${embedded ? '-embedded' : ''}`,
    });

    res.json({
      url: session.url || null,
      client_secret: session.client_secret || null,
      session_id: session.id,
      embedded,
      amount_cents: amount,
    });
  } catch (err) {
    next(err);
  }
});

// Stripe sends the customer back here. The session is verified with the
// secret key before anything is marked paid — the query string alone is never
// trusted, so a crafted ?session_id= cannot confirm a booking for free.
app.post('/api/bookings/:id/confirm-checkout', async (req, res, next) => {
  try {
    if (!stripe.isConfigured()) throw httpError(503, 'Card payments are not configured.');

    const id = Number(req.params.id);
    const sessionId = String((req.body || {}).session_id || '').trim();
    if (!sessionId) throw httpError(400, 'Missing payment reference.');

    const booking = await getBooking(id);
    if (!booking) throw httpError(404, 'Booking not found.');

    if (booking.status === 'confirmed' && booking.payment_ref) {
      return res.json({ booking: serializeBooking(booking), already: true });
    }

    const session = await stripe.retrieveSession(sessionId);

    if (String(session.metadata?.booking_id || '') !== String(id)) {
      throw httpError(409, 'That payment belongs to a different booking.');
    }
    if (session.payment_status !== 'paid') {
      throw httpError(402, 'Stripe has not marked this payment as complete yet.');
    }

    const ref = session.payment_intent || session.id;
    const confirmed = await store.bookings.confirmPaid(id, String(ref));
    if (!confirmed) throw httpError(409, 'This booking is no longer active.');

    await sendText(confirmed, confirmationText(confirmed), 'confirmation');
    res.json({ booking: serializeBooking(confirmed) });
  } catch (err) {
    next(err);
  }
});

app.post('/api/bookings/:id/pay', async (req, res, next) => {
  try {
    // The mock processor must never be reachable once Stripe is configured.
    // A tab left open from before the switch would otherwise "pay" for free
    // and record a mock_pi_… reference that exists in no real account.
    if (stripe.isConfigured()) {
      throw httpError(409, 'This salon now takes the deposit on Stripe. Reload the page and try again.');
    }

    const id = Number(req.params.id);
    const booking = await getBooking(id);
    if (!booking) throw httpError(404, 'Booking not found.');
    if (booking.status === 'confirmed') throw httpError(409, 'This booking is already paid.');
    if (booking.status !== 'pending') throw httpError(409, 'This booking is no longer active. Please pick a new slot.');
    if (!booking.hold_expires_at || booking.hold_expires_at <= nowIso()) {
      throw httpError(409, 'Your 10-minute hold expired. Please pick a time again.');
    }

    const body = req.body || {};
    const digits = String(body.card_number || '').replace(/\D/g, '');
    const expiry = String(body.expiry || '').trim();
    const cvc = String(body.cvc || '').replace(/\D/g, '');

    if (digits.length < 15 || digits.length > 16) throw httpError(400, 'Enter a valid card number.');
    const expMatch = expiry.match(/^(\d{1,2})\s*\/\s*(\d{2})$/);
    if (!expMatch) throw httpError(400, 'Enter the expiry as MM/YY.');
    const month = Number(expMatch[1]);
    const year = 2000 + Number(expMatch[2]);
    if (month < 1 || month > 12) throw httpError(400, 'That expiry month looks wrong.');
    if (new Date(year, month, 1) <= new Date()) throw httpError(400, 'That card has expired.');
    if (cvc.length < 3 || cvc.length > 4) throw httpError(400, 'Enter the 3-digit security code.');

    // Mock processor: 4242… succeeds, any card ending 0002 is declined.
    if (digits.endsWith('0002')) {
      return res.status(402).json({ error: 'Card declined (test card). Try 4242 4242 4242 4242.' });
    }

    const paymentRef = `mock_pi_${crypto.randomBytes(8).toString('hex')}`;

    // Atomic: only lands if the row is still pending and the hold is live.
    const confirmed = await store.bookings.confirmPayment(id, paymentRef);
    if (!confirmed) throw httpError(409, 'Your 10-minute hold expired. Please pick a time again.');

    await sendText(confirmed, confirmationText(confirmed), 'confirmation');
    res.json({ booking: serializeBooking(confirmed) });
  } catch (err) {
    next(err);
  }
});

app.get('/api/me/bookings', async (req, res, next) => {
  try {
    if (!req.session) throw httpError(401, 'Sign in to see your bookings.');
    const customer = await customerForSession(req.session);
    if (!customer) return res.json({ customer: null, bookings: [] });

    const rows = await store.bookings.listByCustomer(customer.id);
    res.json({
      customer: { name: customer.name, phone: customer.phone, email: customer.email },
      bookings: rows.filter((b) => b.status !== 'expired').map(serializeBooking),
    });
  } catch (err) {
    next(err);
  }
});

app.get('/api/bookings', async (req, res, next) => {
  try {
    const key = phoneKey(req.query.phone);
    if (key.length < 7) throw httpError(400, 'Enter the phone number you booked with.');
    const customer = await store.customers.byPhoneKey(key);
    if (!customer) return res.json({ customer: null, bookings: [] });

    const rows = await store.bookings.listByCustomer(customer.id);

    res.json({
      customer: { name: customer.name, phone: customer.phone, email: customer.email },
      bookings: rows.filter((b) => b.status !== 'expired').map(serializeBooking),
    });
  } catch (err) {
    next(err);
  }
});

app.post('/api/bookings/:id/cancel', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const key = phoneKey((req.body || {}).phone);
    const row = await getBooking(id);
    if (!row) throw httpError(404, 'Booking not found.');
    if (phoneKey(row.customer_phone) !== key) throw httpError(403, 'That phone number does not match this booking.');
    if (row.status !== 'confirmed') throw httpError(409, 'This booking cannot be cancelled online.');

    const until = avail.msUntil(row.date, row.start_time);
    if (until <= 0) throw httpError(409, 'This appointment has already started.');
    const refunded = until >= cfg.CANCEL_HOURS * 3600 * 1000 && row.payment_status === 'paid';

    await store.bookings.update(id, {
      status: 'cancelled',
      payment_status: refunded ? 'refunded' : row.payment_status,
    });

    const updated = await getBooking(id);
    await sendText(updated, cancellationText(updated, refunded), 'cancellation');
    res.json({ booking: serializeBooking(updated), refunded });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------- owner API

function ownerOnly(req, res, next) {
  if (req.session && req.session.role === 'owner') return next();
  if (req.get('x-owner-pin') === OWNER_PIN) return next(); // break-glass while Google is off
  if (req.session) return res.status(403).json({ error: 'That account is not the salon owner.' });
  res.status(401).json({ error: 'Sign in as the owner, or enter the PIN.' });
}

app.post('/api/owner/login', (req, res) => {
  if ((req.body || {}).pin === OWNER_PIN) return res.json({ ok: true });
  res.status(401).json({ error: 'Wrong PIN. Try again.' });
});

app.get('/api/owner/agenda', ownerOnly, async (req, res, next) => {
  try {
    const date = isDateStr(req.query.date) ? req.query.date : todayStr();
    const bookings = (await store.bookings.listByDate(date)).map(serializeBooking);
    const live = bookings.filter((b) => b.status === 'confirmed' || b.status === 'completed');
    res.json({
      date,
      bookings,
      stats: {
        appointments: live.length,
        revenue_cents: live.reduce((sum, b) => sum + b.price_cents, 0),
        deposit_cents: bookings
          .filter((b) => b.payment_status === 'paid')
          .reduce((sum, b) => sum + b.deposit_cents, 0),
        outstanding: live.filter((b) => b.payment_status !== 'paid').length,
        completed: bookings.filter((b) => b.status === 'completed').length,
        no_shows: bookings.filter((b) => b.status === 'no_show').length,
      },
    });
  } catch (err) {
    next(err);
  }
});

app.get('/api/owner/week', ownerOnly, async (req, res, next) => {
  try {
    const anchor = isDateStr(req.query.date) ? req.query.date : todayStr();
    const start = startOfWeek(anchor);
    const days = [];
    for (let i = 0; i < 7; i++) {
      const date = addDays(start, i);
      const bookings = (await store.bookings.listByDate(date)).map(serializeBooking);
      const live = bookings.filter((b) => b.status === 'confirmed' || b.status === 'completed');
      days.push({
        date,
        closed: !avail.isOpen(date),
        bookings,
        count: live.length,
        revenue_cents: live.reduce((sum, b) => sum + b.price_cents, 0),
      });
    }
    res.json({ start, days });
  } catch (err) {
    next(err);
  }
});

app.get('/api/owner/bookings', ownerOnly, async (req, res, next) => {
  try {
    const q = String(req.query.q || '').trim();
    const status = String(req.query.status || '').trim();
    const bookings = await store.bookings.search({ q, status });
    res.json({ bookings: bookings.map(serializeBooking) });
  } catch (err) {
    next(err);
  }
});

app.get('/api/owner/customers', ownerOnly, async (req, res, next) => {
  try {
    res.json(await store.customers.withStats());
  } catch (err) {
    next(err);
  }
});

app.get('/api/owner/messages', ownerOnly, async (req, res, next) => {
  try {
    res.json({ messages: await store.messages.recent(100) });
  } catch (err) {
    next(err);
  }
});

app.patch('/api/owner/bookings/:id', ownerOnly, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const status = String((req.body || {}).status || '');
    if (!['confirmed', 'completed', 'no_show', 'cancelled'].includes(status)) {
      throw httpError(400, 'Unknown status.');
    }
    const row = await getBooking(id);
    if (!row) throw httpError(404, 'Booking not found.');

    await store.bookings.update(id, { status });
    const updated = await getBooking(id);

    if (status === 'cancelled' && row.status !== 'cancelled') {
      await sendText(
        updated,
        `GroomRoom: ${updated.dog_name}'s ${updated.service_name.toLowerCase()} on ${prettyDate(
          updated.date
        )} at ${prettyTime(updated.start_time)} has been cancelled. Call ${cfg.SALON_PHONE} with any questions. — Chis`,
        'cancellation'
      );
    }
    res.json({ booking: serializeBooking(updated) });
  } catch (err) {
    next(err);
  }
});

app.post('/api/owner/bookings', ownerOnly, async (req, res, next) => {
  try {
    const body = req.body || {};
    const { svc, date, start, startMin } = validateSlotInput(body);

    const name = String(body.name || '').trim();
    const phone = String(body.phone || '').trim();
    const dogName = String(body.dog_name || '').trim();
    if (name.length < 2) throw httpError(400, "Enter the customer's name.");
    if (phoneKey(phone).length < 7) throw httpError(400, 'Enter a valid phone number.');
    if (!dogName) throw httpError(400, "Enter the dog's name.");

    if (!(await avail.isFree(date, startMin, svc.duration))) {
      throw httpError(409, 'That slot overlaps another booking.');
    }

    const c = await upsertCustomer({ name, phone, email: String(body.email || '').trim() });
    const dogRow = await upsertDog(c.id, {
      name: dogName,
      breed: String(body.breed || '').trim() || null,
      size: ['Small', 'Medium', 'Large'].includes(body.size) ? body.size : null,
      notes: String(body.dog_notes || '').trim() || null,
    });
    const created = await insertBooking({
      customerId: c.id,
      dogId: dogRow.id,
      svc,
      date,
      start,
      startMin,
      status: 'confirmed',
      paymentStatus: 'unpaid',
      source: 'manual',
      notes: String(body.notes || '').trim() || null,
    });

    res.status(201).json({ booking: serializeBooking(created) });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------- background jobs

async function runJobs() {
  try {
    await store.bookings.expireHolds();

    const due = await store.bookings.dueReminders();
    for (const b of due) {
      const stillUpcoming = avail.appointmentDate(b.date, b.start_time).getTime() > Date.now();
      if (stillUpcoming) await sendText(b, reminderText(b), 'reminder');
      await store.bookings.markReminderSent(b.id);
    }
  } catch (err) {
    console.error('[jobs]', err.message);
  }
}

// A serverless platform freezes the process between requests, so a timer there
// is pointless — cron hits /api/cron/jobs instead (see vercel.json).
const SERVERLESS = Boolean(process.env.VERCEL);
if (!SERVERLESS) {
  runJobs();
  setInterval(runJobs, 15000);
}

// Cron entry point: expires stale holds and sends due reminders.
// Vercel Cron calls it with a bearer token so it cannot be triggered by randoms.
app.get('/api/cron/jobs', async (req, res, next) => {
  try {
    const secret = process.env.CRON_SECRET;
    if (secret && req.get('authorization') !== `Bearer ${secret}`) {
      throw httpError(401, 'Not authorised.');
    }
    if (req.query.run !== '1' && !secret) throw httpError(403, 'Set CRON_SECRET to enable.');
    await runJobs();
    res.json({ ok: true, ran_at: nowIso() });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------- errors

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Malformed request.' });
  }
  const status = err.status || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ error: err.message || 'Something went wrong.' });
});

// Local development: start a real HTTP server. On Vercel the platform imports
// this module and calls app.handle() instead (see api/index.js).
if (require.main === module) {
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`GroomRoom running at http://localhost:${PORT}  (owner PIN: ${OWNER_PIN})`);
    console.log(`Data: ${store.driver}${store.driver === 'supabase' ? ` → ${process.env.SUPABASE_URL}` : ''}`);
    console.log(`Timezone: ${process.env.TZ} — today is ${todayStr()}`);
  });
}

// Vercel's zero-config Node runtime takes server.js as the entrypoint and
// expects a (req, res) handler — so export a function, with `app` hung off it
// for the local server and for tests.
function handler(req, res) {
  return app.handle(req, res);
}

module.exports = handler;
module.exports.app = app;
