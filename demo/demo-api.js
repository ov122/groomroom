/* GroomRoom demo API — runs entirely in the browser, no server needed.
   Mirrors the real Express + SQLite backend so the same front-end code works offline. */
(function () {
  'use strict';

  const KEY = 'groomroom_demo_v2';
  const OWNER_PIN = '1234';
  const DEPOSIT = 2900;
  const OPEN = 9 * 60;
  const CLOSE = 18 * 60;
  const STEP = 30;
  const BUFFER = 15;
  const LEAD = 60;
  const HOLD_MIN = 10;
  const CANCEL_H = 24;

  const SERVICES = [
    { id: 'full', name: 'Full groom', blurb: 'Bath, haircut, blow-dry, nails and ears. The whole spa day.', duration: 90, price_cents: 8500 },
    { id: 'bath', name: 'Bath & tidy', blurb: 'A good wash and dry, plus face and paw tidy-up.', duration: 60, price_cents: 5500 },
    { id: 'nails', name: 'Nails & ears', blurb: 'Quick nail trim and ear clean. In and out in half an hour.', duration: 30, price_cents: 3500 },
  ];
  const SVC = Object.fromEntries(SERVICES.map((s) => [s.id, s]));

  // ---------------------------------------------------------------- store
  let mem = null;

  function load() {
    if (mem) return mem;
    try {
      const raw = window.localStorage.getItem(KEY);
      if (raw) {
        mem = JSON.parse(raw);
        return mem;
      }
    } catch (_) { /* storage blocked — keep in memory */ }
    mem = seed();
    save();
    return mem;
  }

  function save() {
    try { window.localStorage.setItem(KEY, JSON.stringify(mem)); } catch (_) { /* ignore */ }
  }

  function reset() {
    mem = seed();
    save();
  }

  // ---------------------------------------------------------------- dates
  function iso(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }
  const today = () => iso(new Date());
  function addDays(dateStr, n) {
    const d = new Date(`${dateStr}T12:00:00`);
    d.setDate(d.getDate() + n);
    return iso(d);
  }
  function startOfWeek(dateStr) {
    const d = new Date(`${dateStr}T12:00:00`);
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    return iso(d);
  }
  function toMin(t) { const [h, m] = t.split(':').map(Number); return h * 60 + m; }
  function toTime(min) { return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`; }
  function prettyDate(dateStr) {
    return new Date(`${dateStr}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  }
  function prettyTime(t) {
    const [h, m] = t.split(':').map(Number);
    return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
  }
  function apptTime(dateStr, start) { return new Date(`${dateStr}T${start}:00`).getTime(); }
  function nowIso() { return new Date().toISOString(); }

  const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  function makeCode(s) {
    let out = 'GR-';
    for (let i = 0; i < 4; i++) out += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
    return s.bookings.some((b) => b.code === out) ? makeCode(s) : out;
  }
  const phoneKey = (v) => String(v || '').replace(/\D/g, '');
  const money = (c) => `$${Math.round(c / 100)}`;

  // ---------------------------------------------------------------- seed
  function seed() {
    const s = { seq: { customer: 0, dog: 0, booking: 0, message: 0 }, customers: [], dogs: [], bookings: [], messages: [] };
    const t = today();
    const people = [
      { name: 'Maya Patel', phone: '555-0142', email: 'maya.patel@example.com', dogs: [{ name: 'Biscuit', breed: 'Golden Retriever', size: 'Large', notes: 'Hates the hairdryer — go slow around his ears.' }] },
      { name: 'Tom Nguyen', phone: '555-0177', email: 'tom.nguyen@example.com', dogs: [{ name: 'Pepper', breed: 'Miniature Schnauzer', size: 'Small', notes: 'Breed cut — keep the beard!' }] },
      { name: 'Aisha Rahman', phone: '555-0193', email: 'aisha.r@example.com', dogs: [{ name: 'Mochi', breed: 'Maltipoo', size: 'Small', notes: 'A little anxious. Towel wrap calms her down.' }] },
      { name: 'Dan Kowalski', phone: '555-0110', email: 'dan.k@example.com', dogs: [{ name: 'Rocky', breed: 'French Bulldog', size: 'Medium', notes: 'Sensitive paws. No perfume.' }] },
      { name: 'Priya Shah', phone: '555-0128', email: 'priya.shah@example.com', dogs: [{ name: 'Coco', breed: 'Cavapoo', size: 'Small', notes: 'Loves the peanut butter lick mat.' }, { name: 'Simba', breed: 'Labrador', size: 'Large', notes: 'Big shedder. Deshedding shampoo.' }] },
    ];
    const byKey = {};
    const dogByKey = {};
    for (const p of people) {
      const c = { id: ++s.seq.customer, name: p.name, phone: p.phone, phone_key: phoneKey(p.phone), email: p.email, created_at: nowIso() };
      s.customers.push(c);
      byKey[p.phone.replace(/\D/g, '').slice(-4)] = c;
      for (const d of p.dogs) {
        const dog = { id: ++s.seq.dog, customer_id: c.id, name: d.name, breed: d.breed, size: d.size, notes: d.notes };
        s.dogs.push(dog);
        dogByKey[d.name] = dog;
      }
    }

    const rows = [
      ['Biscuit', 'full', -14, '10:00', 'completed'], ['Pepper', 'bath', -14, '13:00', 'completed'],
      ['Rocky', 'nails', -10, '15:30', 'completed'],
      ['Mochi', 'full', -7, '09:30', 'completed'], ['Coco', 'bath', -7, '14:00', 'completed'], ['Rocky', 'nails', -7, '16:30', 'no_show'],
      ['Simba', 'full', -3, '11:00', 'completed'], ['Biscuit', 'nails', -3, '14:30', 'completed'],
      ['Biscuit', 'full', 0, '09:00', 'auto'], ['Pepper', 'bath', 0, '11:00', 'auto'], ['Mochi', 'full', 0, '13:30', 'auto'],
      ['Simba', 'bath', 0, '16:30', 'auto'], ['Rocky', 'nails', 0, '17:30', 'auto'],
      ['Coco', 'bath', 1, '10:00', 'confirmed'], ['Biscuit', 'full', 1, '12:00', 'confirmed'], ['Pepper', 'nails', 1, '15:00', 'confirmed'],
      ['Mochi', 'full', 2, '09:30', 'confirmed'], ['Rocky', 'bath', 2, '14:00', 'manual'], ['Simba', 'full', 3, '11:00', 'confirmed'],
      ['Coco', 'bath', 4, '11:00', 'cancelled'],
    ];

    for (const [dogName, svcId, offset, time, kind] of rows) {
      const dog = dogByKey[dogName];
      const customer = s.customers.find((c) => c.id === dog.customer_id);
      const svc = SVC[svcId];
      const date = addDays(t, offset);
      const startMin = toMin(time);
      const endMin = startMin + svc.duration;
      const end = apptTime(date, time) + svc.duration * 60000;
      let status = kind;
      if (kind === 'auto') status = end < Date.now() ? 'completed' : 'confirmed';
      if (kind === 'manual') status = 'confirmed';
      const paid = kind !== 'manual';
      const booking = {
        id: ++s.seq.booking, code: makeCode(s), customer_id: customer.id, dog_id: dog.id,
        service_id: svc.id, service_name: svc.name, price_cents: svc.price_cents, duration_min: svc.duration,
        date, start_time: time, end_time: toTime(endMin), start_min: startMin, end_min: endMin,
        status, deposit_cents: Math.min(DEPOSIT, svc.price_cents),
        payment_status: kind === 'cancelled' ? 'refunded' : paid ? 'paid' : 'unpaid',
        payment_ref: paid ? `mock_pi_demo${s.seq.booking}` : null,
        hold_expires_at: null,
        reminder_due_at: new Date(apptTime(date, time) - 864e5).toISOString(),
        reminder_sent_at: apptTime(date, time) < Date.now() ? new Date(apptTime(date, time) - 828e5).toISOString() : null,
        notes: kind === 'manual' ? 'Phoned in. Deposit to collect at the appointment.' : null,
        source: kind === 'manual' ? 'manual' : 'online',
        created_at: new Date(apptTime(date, time) - 72 * 36e5).toISOString(),
      };
      s.bookings.push(booking);

      if (booking.payment_status !== 'unpaid') {
        s.messages.push({
          id: ++s.seq.message, booking_id: booking.id, phone: customer.phone, kind: 'confirmation',
          body: `GroomRoom: ${dog.name}'s ${svc.name.toLowerCase()} is booked for ${prettyDate(date)} at ${prettyTime(time)}, with a ${money(booking.deposit_cents)} deposit paid. Ref ${booking.code}. Need to change it? Call 555-0100. — Chis`,
          created_at: new Date(apptTime(date, time) - 71 * 36e5).toISOString(),
        });
      }
      if (booking.status === 'cancelled') {
        s.messages.push({
          id: ++s.seq.message, booking_id: booking.id, phone: customer.phone, kind: 'cancellation',
          body: `GroomRoom: ${dog.name}'s ${svc.name.toLowerCase()} on ${prettyDate(date)} at ${prettyTime(time)} is cancelled. Your ${money(booking.deposit_cents)} deposit has been refunded. — Chis`,
          created_at: new Date(apptTime(date, time) - 48 * 36e5).toISOString(),
        });
      }
    }
    return s;
  }

  // ---------------------------------------------------------------- logic
  function activeRows(s, date) {
    return s.bookings.filter((b) =>
      b.date === date && (
        b.status === 'confirmed' || b.status === 'completed' ||
        (b.status === 'pending' && b.hold_expires_at && b.hold_expires_at > nowIso())
      )
    );
  }

  function blocked(s, date, startMin, duration) {
    const endMin = startMin + duration;
    return activeRows(s, date).some((r) => startMin < r.end_min + BUFFER && r.start_min < endMin + BUFFER);
  }

  function slotsFor(s, date, svc) {
    const rows = activeRows(s, date);
    const now = new Date();
    const nowMin = now.getHours() * 60 + now.getMinutes();
    const isToday = date === today();
    const out = [];
    for (let start = OPEN; start + svc.duration <= CLOSE; start += STEP) {
      if (isToday && start < nowMin + LEAD) continue;
      const clash = rows.some((r) => start < r.end_min + BUFFER && r.start_min < start + svc.duration + BUFFER);
      if (!clash) out.push({ start: toTime(start), end: toTime(start + svc.duration) });
    }
    return out;
  }

  function serialize(s, b) {
    const dog = s.dogs.find((d) => d.id === b.dog_id) || {};
    const customer = s.customers.find((c) => c.id === b.customer_id) || {};
    const until = apptTime(b.date, b.start_time) - Date.now();
    return {
      id: b.id, code: b.code, service_id: b.service_id, service_name: b.service_name,
      price_cents: b.price_cents, duration_min: b.duration_min, date: b.date,
      start_time: b.start_time, end_time: b.end_time, status: b.status,
      deposit_cents: b.deposit_cents, payment_status: b.payment_status, payment_ref: b.payment_ref,
      notes: b.notes, source: b.source, reminder_sent: Boolean(b.reminder_sent_at),
      can_cancel: b.status === 'confirmed' && until > 0,
      refund_on_cancel: until >= CANCEL_H * 36e5,
      dog: { name: dog.name, breed: dog.breed, size: dog.size, notes: dog.notes },
      customer: { name: customer.name, phone: customer.phone, email: customer.email },
      created_at: b.created_at,
    };
  }

  function runJobs() {
    const s = load();
    let changed = false;
    const now = nowIso();
    for (const b of s.bookings) {
      if (b.status === 'pending' && b.payment_status === 'unpaid' && b.hold_expires_at && b.hold_expires_at <= now) {
        b.status = 'expired';
        changed = true;
      }
      if (b.status === 'confirmed' && !b.reminder_sent_at && b.reminder_due_at && b.reminder_due_at <= now) {
        if (apptTime(b.date, b.start_time) > Date.now()) {
          const dog = s.dogs.find((d) => d.id === b.dog_id) || {};
          const customer = s.customers.find((c) => c.id === b.customer_id) || {};
          s.messages.push({
            id: ++s.seq.message, booking_id: b.id, phone: customer.phone, kind: 'reminder',
            body: `GroomRoom reminder: ${dog.name}'s ${b.service_name.toLowerCase()} is tomorrow at ${prettyTime(b.start_time)}. Can't make it? Call 555-0100 so another good dog can have the slot.`,
            created_at: now,
          });
        }
        b.reminder_sent_at = now;
        changed = true;
      }
    }
    if (changed) save();
  }

  function upsertCustomer(s, { name, phone, email }) {
    const key = phoneKey(phone);
    let c = s.customers.find((x) => x.phone_key === key);
    if (!c) {
      c = { id: ++s.seq.customer, name, phone, phone_key: key, email: email || '', created_at: nowIso() };
      s.customers.push(c);
    } else {
      c.name = name;
      if (email) c.email = email;
    }
    return c;
  }

  function upsertDog(s, customerId, { name, breed, size, notes }) {
    let d = s.dogs.find((x) => x.customer_id === customerId && x.name.toLowerCase() === String(name).toLowerCase());
    if (!d) {
      d = { id: ++s.seq.dog, customer_id: customerId, name, breed: breed || '', size: size || '', notes: notes || '' };
      s.dogs.push(d);
    } else {
      if (breed) d.breed = breed;
      if (size) d.size = size;
      if (notes) d.notes = notes;
    }
    return d;
  }

  function createBooking(s, { customer, dog, svc, date, start, startMin, status, source, notes }) {
    const b = {
      id: ++s.seq.booking, code: makeCode(s), customer_id: customer.id, dog_id: dog.id,
      service_id: svc.id, service_name: svc.name, price_cents: svc.price_cents, duration_min: svc.duration,
      date, start_time: start, end_time: toTime(startMin + svc.duration), start_min: startMin,
      end_min: startMin + svc.duration, status,
      deposit_cents: Math.min(DEPOSIT, svc.price_cents),
      payment_status: 'unpaid', payment_ref: null,
      hold_expires_at: status === 'pending' ? new Date(Date.now() + HOLD_MIN * 60000).toISOString() : null,
      reminder_due_at: new Date(apptTime(date, start) - 864e5).toISOString(),
      reminder_sent_at: null, notes: notes || null, source: source || 'online',
      created_at: nowIso(),
    };
    s.bookings.push(b);
    return b;
  }

  function validateSlot(body) {
    const svc = SVC[body.service_id];
    if (!svc) return { error: 'Choose a service.' };
    const date = body.date;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) return { error: 'Choose a date.' };
    if (date < today()) return { error: 'That date has already passed.' };
    if (date > addDays(today(), 60)) return { error: 'Bookings are open up to 60 days ahead.' };
    const start = String(body.start || '');
    if (!/^\d{2}:\d{2}$/.test(start)) return { error: 'Choose a time.' };
    const startMin = toMin(start);
    if (startMin % STEP !== 0) return { error: 'Choose a time on the half hour.' };
    if (startMin < OPEN || startMin + svc.duration > CLOSE) return { error: 'That time is outside opening hours.' };
    const until = apptTime(date, start) - Date.now();
    if (until < 0) return { error: 'That time has already passed.' };
    if (until < LEAD * 60000) return { error: 'That time is too soon — pick a later slot.' };
    return { svc, date, start, startMin };
  }

  // ---------------------------------------------------------------- routing
  function ok(data, status = 200) {
    return Promise.resolve(new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } }));
  }
  function fail(status, message) {
    return Promise.resolve(new Response(JSON.stringify({ error: message }), { status, headers: { 'content-type': 'application/json' } }));
  }

  function handle(rawUrl, init) {
    runJobs();
    const s = load();
    const url = new URL(rawUrl, window.location.href);
    const path = url.pathname.replace(/^.*\/api\//, '/api/');
    const method = (init.method || 'GET').toUpperCase();
    const headers = init.headers || {};
    const pin = headers['x-owner-pin'] || headers['X-Owner-Pin'];
    let body = {};
    try { body = init.body ? JSON.parse(init.body) : {}; } catch (_) { body = {}; }

    const ownerOnly = (fn) => (pin === OWNER_PIN ? fn() : fail(401, 'Wrong PIN.'));

    // ---- public
    if (path === '/api/services') {
      return ok({ services: SERVICES, deposit_cents: DEPOSIT, salon_phone: '555-0100', hours: { open: '09:00', close: '18:00' }, cancel_hours: CANCEL_H, demo: { payments: 'mock', sms: 'logged' } });
    }

    if (path === '/api/availability') {
      const svc = SVC[url.searchParams.get('service_id')];
      const date = url.searchParams.get('date');
      if (!svc) return fail(400, 'Choose a service.');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) return fail(400, 'Choose a date.');
      if (date < today() || date > addDays(today(), 60)) return ok({ date, open: false, reason: 'outside-window', slots: [] });
      return ok({ date, open: true, reason: null, slots: slotsFor(s, date, svc) });
    }

    if (path === '/api/bookings/hold' && method === 'POST') {
      const v = validateSlot(body);
      if (v.error) return fail(400, v.error);
      const customerIn = body.customer || {};
      const dogIn = body.dog || {};
      if (String(customerIn.name || '').trim().length < 2) return fail(400, 'Please enter your name.');
      if (phoneKey(customerIn.phone).length < 7) return fail(400, 'Please enter a valid phone number.');
      if (!String(dogIn.name || '').trim()) return fail(400, "Please enter your dog's name.");

      // drop this customer's own stale holds
      const prior = s.customers.find((c) => c.phone_key === phoneKey(customerIn.phone));
      if (prior) {
        s.bookings.forEach((b) => {
          if (b.customer_id === prior.id && b.status === 'pending' && b.payment_status === 'unpaid') b.status = 'expired';
        });
      }
      if (blocked(s, v.date, v.startMin, v.svc.duration)) return fail(409, 'That slot was just taken. Pick another time.');

      const customer = upsertCustomer(s, customerIn);
      const dog = upsertDog(s, customer.id, dogIn);
      const b = createBooking(s, {
        customer, dog, svc: v.svc, date: v.date, start: v.start, startMin: v.startMin,
        status: 'pending', source: 'online', notes: body.notes,
      });
      save();
      return ok({ booking: serialize(s, b), hold_minutes: HOLD_MIN, hold_expires_at: b.hold_expires_at }, 201);
    }

    let m = path.match(/^\/api\/bookings\/(\d+)\/pay$/);
    if (m && method === 'POST') {
      const b = s.bookings.find((x) => x.id === Number(m[1]));
      if (!b) return fail(404, 'Booking not found.');
      if (b.status === 'confirmed') return fail(409, 'This booking is already paid.');
      if (b.status !== 'pending') return fail(409, 'This booking is no longer active. Please pick a new slot.');
      if (!b.hold_expires_at || b.hold_expires_at <= nowIso()) return fail(409, 'Your 10-minute hold expired. Please pick a time again.');

      const digits = String(body.card_number || '').replace(/\D/g, '');
      const exp = String(body.expiry || '').trim().match(/^(\d{1,2})\s*\/\s*(\d{2})$/);
      const cvc = String(body.cvc || '').replace(/\D/g, '');
      if (digits.length < 15 || digits.length > 16) return fail(400, 'Enter a valid card number.');
      if (!exp) return fail(400, 'Enter the expiry as MM/YY.');
      const month = Number(exp[1]);
      const year = 2000 + Number(exp[2]);
      if (month < 1 || month > 12) return fail(400, 'That expiry month looks wrong.');
      if (new Date(year, month, 1) <= new Date()) return fail(400, 'That card has expired.');
      if (cvc.length < 3) return fail(400, 'Enter the 3-digit security code.');
      if (digits.endsWith('0002')) return fail(402, 'Card declined (test card). Try 4242 4242 4242 4242.');

      b.status = 'confirmed';
      b.payment_status = 'paid';
      b.payment_ref = `mock_pi_${Math.random().toString(16).slice(2, 10)}`;
      b.hold_expires_at = null;
      const dog = s.dogs.find((d) => d.id === b.dog_id) || {};
      const customer = s.customers.find((c) => c.id === b.customer_id) || {};
      s.messages.push({
        id: ++s.seq.message, booking_id: b.id, phone: customer.phone, kind: 'confirmation',
        body: `GroomRoom: ${dog.name}'s ${b.service_name.toLowerCase()} is booked for ${prettyDate(b.date)} at ${prettyTime(b.start_time)}, with a ${money(b.deposit_cents)} deposit paid. Ref ${b.code}. Need to change it? Call 555-0100. — Chis`,
        created_at: nowIso(),
      });
      save();
      return ok({ booking: serialize(s, b) });
    }

    if (path === '/api/bookings' && method === 'GET') {
      const key = phoneKey(url.searchParams.get('phone'));
      if (key.length < 7) return fail(400, 'Enter the phone number you booked with.');
      const customer = s.customers.find((c) => c.phone_key === key);
      if (!customer) return ok({ customer: null, bookings: [] });
      const list = s.bookings
        .filter((b) => b.customer_id === customer.id && b.status !== 'expired')
        .sort((a, b) => (b.date + b.start_time).localeCompare(a.date + a.start_time))
        .map((b) => serialize(s, b));
      return ok({ customer: { name: customer.name, phone: customer.phone, email: customer.email }, bookings: list });
    }

    m = path.match(/^\/api\/bookings\/(\d+)\/cancel$/);
    if (m && method === 'POST') {
      const b = s.bookings.find((x) => x.id === Number(m[1]));
      if (!b) return fail(404, 'Booking not found.');
      const customer = s.customers.find((c) => c.id === b.customer_id) || {};
      if (phoneKey(customer.phone) !== phoneKey(body.phone)) return fail(403, 'That phone number does not match this booking.');
      if (b.status !== 'confirmed') return fail(409, 'This booking cannot be cancelled online.');
      const until = apptTime(b.date, b.start_time) - Date.now();
      if (until <= 0) return fail(409, 'This appointment has already started.');
      const refunded = until >= CANCEL_H * 36e5 && b.payment_status === 'paid';
      b.status = 'cancelled';
      if (refunded) b.payment_status = 'refunded';
      const dog = s.dogs.find((d) => d.id === b.dog_id) || {};
      s.messages.push({
        id: ++s.seq.message, booking_id: b.id, phone: customer.phone, kind: 'cancellation',
        body: `GroomRoom: ${dog.name}'s ${b.service_name.toLowerCase()} on ${prettyDate(b.date)} at ${prettyTime(b.start_time)} is cancelled. ${refunded ? `Your ${money(b.deposit_cents)} deposit has been refunded.` : `The ${money(b.deposit_cents)} deposit is non-refundable inside ${CANCEL_H} hours.`} — Chis`,
        created_at: nowIso(),
      });
      save();
      return ok({ booking: serialize(s, b), refunded });
    }

    // ---- owner
    if (path === '/api/owner/login' && method === 'POST') {
      return body.pin === OWNER_PIN ? ok({ ok: true }) : fail(401, 'Wrong PIN. Try again.');
    }

    if (path === '/api/owner/agenda') {
      return ownerOnly(() => {
        const date = url.searchParams.get('date') || today();
        const rows = s.bookings.filter((b) => b.date === date && b.status !== 'expired').sort((a, b) => a.start_min - b.start_min);
        const list = rows.map((b) => serialize(s, b));
        const live = list.filter((b) => b.status === 'confirmed' || b.status === 'completed');
        return ok({
          date, bookings: list,
          stats: {
            appointments: live.length,
            revenue_cents: live.reduce((n, b) => n + b.price_cents, 0),
            deposit_cents: list.filter((b) => b.payment_status === 'paid').reduce((n, b) => n + b.deposit_cents, 0),
            outstanding: live.filter((b) => b.payment_status !== 'paid').length,
            completed: list.filter((b) => b.status === 'completed').length,
            no_shows: list.filter((b) => b.status === 'no_show').length,
          },
        });
      });
    }

    if (path === '/api/owner/week') {
      return ownerOnly(() => {
        const anchor = url.searchParams.get('date') || today();
        const start = startOfWeek(anchor);
        const days = [];
        for (let i = 0; i < 7; i++) {
          const date = addDays(start, i);
          const list = s.bookings.filter((b) => b.date === date && b.status !== 'expired').sort((a, b) => a.start_min - b.start_min).map((b) => serialize(s, b));
          const live = list.filter((b) => b.status === 'confirmed' || b.status === 'completed');
          days.push({ date, closed: false, bookings: list, count: live.length, revenue_cents: live.reduce((n, b) => n + b.price_cents, 0) });
        }
        return ok({ start, days });
      });
    }

    if (path === '/api/owner/bookings' && method === 'GET') {
      return ownerOnly(() => {
        const q = (url.searchParams.get('q') || '').trim().toLowerCase();
        const status = url.searchParams.get('status') || '';
        let list = s.bookings.filter((b) => b.status !== 'expired');
        if (status) list = list.filter((b) => b.status === status);
        if (q) {
          list = list.filter((b) => {
            const dog = s.dogs.find((d) => d.id === b.dog_id) || {};
            const c = s.customers.find((x) => x.id === b.customer_id) || {};
            return [dog.name, c.name, c.phone, b.code].join(' ').toLowerCase().includes(q);
          });
        }
        list.sort((a, b) => (b.date + b.start_time).localeCompare(a.date + a.start_time));
        return ok({ bookings: list.slice(0, 300).map((b) => serialize(s, b)) });
      });
    }

    if (path === '/api/owner/customers') {
      return ownerOnly(() => ok({
        customers: s.customers.slice().sort((a, b) => a.name.localeCompare(b.name)).map((c) => {
          const mine = s.bookings.filter((b) => b.customer_id === c.id && b.status !== 'expired');
          const done = mine.filter((b) => b.status === 'completed');
          const upcoming = mine.filter((b) => b.status === 'confirmed' || b.status === 'completed')
            .sort((a, b) => b.date.localeCompare(a.date));
          return {
            id: c.id, name: c.name, phone: c.phone, email: c.email,
            booking_count: mine.length,
            spent_cents: done.reduce((n, b) => n + b.price_cents, 0),
            last_visit: upcoming[0] ? upcoming[0].date : null,
            dogs: s.dogs.filter((d) => d.customer_id === c.id).map((d) => ({ id: d.id, name: d.name, breed: d.breed, size: d.size, notes: d.notes })),
          };
        }),
      }));
    }

    if (path === '/api/owner/messages') {
      return ownerOnly(() => ok({
        messages: s.messages.slice().sort((a, b) => b.id - a.id).slice(0, 100).map((msg) => {
          const b = s.bookings.find((x) => x.id === msg.booking_id) || {};
          const dog = s.dogs.find((d) => d.id === b.dog_id) || {};
          return { ...msg, code: b.code || null, dog_name: dog.name || null };
        }),
      }));
    }

    m = path.match(/^\/api\/owner\/bookings\/(\d+)$/);
    if (m && method === 'PATCH') {
      return ownerOnly(() => {
        const b = s.bookings.find((x) => x.id === Number(m[1]));
        if (!b) return fail(404, 'Booking not found.');
        if (!['confirmed', 'completed', 'no_show', 'cancelled'].includes(body.status)) return fail(400, 'Unknown status.');
        const wasCancelled = b.status === 'cancelled';
        b.status = body.status;
        if (body.status === 'cancelled' && !wasCancelled) {
          const customer = s.customers.find((c) => c.id === b.customer_id) || {};
          const dog = s.dogs.find((d) => d.id === b.dog_id) || {};
          s.messages.push({
            id: ++s.seq.message, booking_id: b.id, phone: customer.phone, kind: 'cancellation',
            body: `GroomRoom: ${dog.name}'s ${b.service_name.toLowerCase()} on ${prettyDate(b.date)} at ${prettyTime(b.start_time)} has been cancelled. Call 555-0100 with any questions. — Chis`,
            created_at: nowIso(),
          });
        }
        save();
        return ok({ booking: serialize(s, b) });
      });
    }

    if (path === '/api/owner/bookings' && method === 'POST') {
      return ownerOnly(() => {
        const v = validateSlot(body);
        if (v.error) return fail(400, v.error);
        if (String(body.name || '').trim().length < 2) return fail(400, "Enter the customer's name.");
        if (phoneKey(body.phone).length < 7) return fail(400, 'Enter a valid phone number.');
        if (!String(body.dog_name || '').trim()) return fail(400, "Enter the dog's name.");
        if (blocked(s, v.date, v.startMin, v.svc.duration)) return fail(409, 'That slot overlaps another booking.');
        const customer = upsertCustomer(s, { name: body.name, phone: body.phone, email: body.email });
        const dog = upsertDog(s, customer.id, { name: body.dog_name, breed: body.breed, size: body.size, notes: body.dog_notes });
        const b = createBooking(s, {
          customer, dog, svc: v.svc, date: v.date, start: v.start, startMin: v.startMin,
          status: 'confirmed', source: 'manual', notes: body.notes,
        });
        b.payment_status = 'unpaid';
        save();
        return ok({ booking: serialize(s, b) }, 201);
      });
    }

    return fail(404, 'Not found.');
  }

  // ---------------------------------------------------------------- fetch shim
  const realFetch = window.fetch ? window.fetch.bind(window) : null;
  window.fetch = function (input, init) {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    if (!/\/api\//.test(url)) {
      return realFetch ? realFetch(input, init) : Promise.reject(new Error('Offline demo'));
    }
    try {
      return handle(url, init || {});
    } catch (err) {
      return fail(500, err.message || 'Something went wrong.');
    }
  };

  window.GRDEMO = { reset, services: SERVICES };
  runJobs();
})();
