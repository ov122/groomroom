'use strict';

process.env.TZ = process.env.SALON_TZ || 'Asia/Kolkata';

require('./env');
const store = require('./store');
const { nowIso, todayStr, addDays } = require('./dates');
const cfg = require('./services');

const force = process.argv.includes('--force');

const today = todayStr();
const at = (offset, time) => ({ date: addDays(today, offset), time });

function iso(dateStr, time = '12:00', addMinutes = 0) {
  const d = new Date(`${dateStr}T${time}:00`);
  d.setMinutes(d.getMinutes() + addMinutes);
  return d.toISOString();
}

function toMin(t) {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
}

function toTime(min) {
  return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
}

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
let codeCounter = 0;
function code() {
  codeCounter += 1;
  let out = '';
  let n = codeCounter * 37 + 11;
  for (let i = 0; i < 4; i++) {
    out += CODE_ALPHABET[n % CODE_ALPHABET.length];
    n = Math.floor(n / 3) + 7;
  }
  return `GR-${out}`;
}

const CUSTOMERS = [
  {
    key: 'maya',
    name: 'Maya Patel',
    phone: '555-0142',
    email: 'maya.patel@example.com',
    dogs: [
      { key: 'biscuit', name: 'Biscuit', breed: 'Golden Retriever', size: 'Large', notes: 'Hates the hairdryer — go slow around his ears.' },
    ],
  },
  {
    key: 'tom',
    name: 'Tom Nguyen',
    phone: '555-0177',
    email: 'tom.nguyen@example.com',
    dogs: [
      { key: 'pepper', name: 'Pepper', breed: 'Miniature Schnauzer', size: 'Small', notes: 'Breed cut — keep the beard!' },
    ],
  },
  {
    key: 'aisha',
    name: 'Aisha Rahman',
    phone: '555-0193',
    email: 'aisha.r@example.com',
    dogs: [
      { key: 'mochi', name: 'Mochi', breed: 'Maltipoo', size: 'Small', notes: 'A little anxious. Towel wrap calms her down.' },
    ],
  },
  {
    key: 'dan',
    name: 'Dan Kowalski',
    phone: '555-0110',
    email: 'dan.k@example.com',
    dogs: [
      { key: 'rocky', name: 'Rocky', breed: 'French Bulldog', size: 'Medium', notes: 'Sensitive paws. No perfume.' },
    ],
  },
  {
    key: 'priya',
    name: 'Priya Shah',
    phone: '555-0128',
    email: 'priya.shah@example.com',
    dogs: [
      { key: 'coco', name: 'Coco', breed: 'Cavapoo', size: 'Small', notes: 'Loves the peanut butter lick mat.' },
      { key: 'simba', name: 'Simba', breed: 'Labrador', size: 'Large', notes: 'Big shedder. Deshedding shampoo.' },
    ],
  },
];

// status: confirmed | completed | no_show | cancelled
const BOOKINGS = [
  // Two weeks back
  { cust: 'maya', dog: 'biscuit', service: 'full', ...at(-14, '10:00'), status: 'completed' },
  { cust: 'tom', dog: 'pepper', service: 'bath', ...at(-14, '13:00'), status: 'completed' },
  { cust: 'dan', dog: 'rocky', service: 'nails', ...at(-10, '15:30'), status: 'completed' },
  // Last week
  { cust: 'aisha', dog: 'mochi', service: 'full', ...at(-7, '09:30'), status: 'completed' },
  { cust: 'priya', dog: 'coco', service: 'bath', ...at(-7, '14:00'), status: 'completed' },
  { cust: 'dan', dog: 'rocky', service: 'nails', ...at(-7, '16:30'), status: 'no_show', notes: 'Did not turn up, no call.' },
  // This week so far
  { cust: 'priya', dog: 'simba', service: 'full', ...at(-3, '11:00'), status: 'completed' },
  { cust: 'maya', dog: 'biscuit', service: 'nails', ...at(-3, '14:30'), status: 'completed' },
  // Today
  { cust: 'maya', dog: 'biscuit', service: 'full', ...at(0, '09:00'), status: 'auto' },
  { cust: 'tom', dog: 'pepper', service: 'bath', ...at(0, '11:00'), status: 'auto' },
  { cust: 'aisha', dog: 'mochi', service: 'full', ...at(0, '13:30'), status: 'auto' },
  { cust: 'priya', dog: 'simba', service: 'bath', ...at(0, '16:30'), status: 'auto' },
  { cust: 'dan', dog: 'rocky', service: 'nails', ...at(0, '17:30'), status: 'auto' },
  // Tomorrow
  { cust: 'priya', dog: 'coco', service: 'bath', ...at(1, '10:00'), status: 'confirmed' },
  { cust: 'maya', dog: 'biscuit', service: 'full', ...at(1, '12:00'), status: 'confirmed' },
  { cust: 'tom', dog: 'pepper', service: 'nails', ...at(1, '15:00'), status: 'confirmed' },
  // Rest of the week
  { cust: 'aisha', dog: 'mochi', service: 'full', ...at(2, '09:30'), status: 'confirmed' },
  { cust: 'dan', dog: 'rocky', service: 'bath', ...at(2, '14:00'), status: 'confirmed', source: 'manual', payment: 'unpaid', notes: 'Phoned in. Deposit to collect at the appointment.' },
  { cust: 'priya', dog: 'simba', service: 'full', ...at(3, '11:00'), status: 'confirmed' },
  // Cancelled
  { cust: 'priya', dog: 'coco', service: 'bath', ...at(4, '11:00'), status: 'cancelled', payment: 'refunded' },
];


const prettyDateOf = (dateStr) =>
  new Date(`${dateStr}T12:00:00`).toLocaleDateString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric',
  });

const prettyTimeOf = (time) => {
  const [h, m] = time.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
};

async function main() {
  console.log(`Seeding ${store.driver}…`);

  const existing = (await store.customers.listAll()).length;
  if (existing > 0 && !force) {
    console.log(`Database already has ${existing} customers — skipping seed. Run "npm run seed -- --force" to reset.`);
    return;
  }

  if (existing > 0) await store.admin.resetAll();

  const cust = {};
  const dogs = {};
  const todayMs = new Date();
  const created = iso(today, '10:00', -60 * 24 * 60);

  for (const c of CUSTOMERS) {
    const row = await store.customers.upsert({
      name: c.name,
      phone: c.phone,
      phoneKey: c.phone.replace(/\D/g, ''),
      email: c.email,
    });
    cust[c.key] = row;
    for (const d of c.dogs) {
      dogs[d.key] = await store.dogs.upsert(row.id, {
        name: d.name, breed: d.breed, size: d.size, notes: d.notes,
      });
    }
  }

  let paidCount = 0;
  let created_count = 0;

  for (const b of BOOKINGS) {
    const svc = cfg.SERVICE_BY_ID[b.service];
    const startMin = toMin(b.time);
    const endMin = startMin + svc.duration;
    const appt = new Date(`${b.date}T${b.time}:00`);

    let status = b.status;
    if (status === 'auto') {
      const ends = new Date(appt.getTime() + svc.duration * 60000);
      status = ends.getTime() < todayMs.getTime() ? 'completed' : 'confirmed';
    }

    const paymentStatus = b.payment || 'paid';
    const paymentRef = paymentStatus === 'unpaid' ? null : `mock_pi_seed${++paidCount}`;
    const reminderSent = status === 'completed' || status === 'no_show' ? iso(b.date, b.time, -23 * 60) : null;

    const booking = await store.bookings.create({
      code: code(),
      customer_id: cust[b.cust].id,
      dog_id: dogs[b.dog].id,
      service_id: svc.id,
      service_name: svc.name,
      price_cents: svc.price_cents,
      duration_min: svc.duration,
      date: b.date,
      start_time: b.time,
      end_time: toTime(endMin),
      start_min: startMin,
      end_min: endMin,
      status,
      deposit_cents: Math.min(cfg.DEPOSIT_CENTS, svc.price_cents),
      payment_status: paymentStatus,
      payment_ref: paymentRef,
      hold_expires_at: null,
      reminder_due_at: iso(b.date, b.time, -24 * 60),
      reminder_sent_at: reminderSent,
      notes: b.notes || null,
      source: b.source || 'online',
    });
    created_count += 1;

    const dogRow = dogs[b.dog];
    const custRow = cust[b.cust];
    const prettyDate = prettyDateOf(b.date);
    const prettyTime = prettyTimeOf(b.time);

    if (paymentStatus !== 'unpaid') {
      await store.messages.add({
        bookingId: booking.id,
        phone: custRow.phone,
        body: `GroomRoom: ${dogRow.name}'s ${svc.name.toLowerCase()} is booked for ${prettyDate} at ${prettyTime}, with a $29 deposit paid. Ref ${booking.code}. Need to change it? Call 555-0100. — Chis`,
        kind: 'confirmation',
      });
    }

    if (reminderSent && appt.getTime() < todayMs.getTime()) {
      await store.messages.add({
        bookingId: booking.id,
        phone: custRow.phone,
        body: `GroomRoom reminder: ${dogRow.name}'s ${svc.name.toLowerCase()} is tomorrow at ${prettyTime}. Can't make it? Call 555-0100 so another good dog can have the slot. 🐾`,
        kind: 'reminder',
      });
    }

    if (status === 'cancelled') {
      await store.messages.add({
        bookingId: booking.id,
        phone: custRow.phone,
        body: `GroomRoom: ${dogRow.name}'s ${svc.name.toLowerCase()} on ${prettyDate} at ${prettyTime} is cancelled. Your $29 deposit has been refunded. — Chis`,
        kind: 'cancellation',
      });
    }
  }

  console.log(
    `Seeded ${CUSTOMERS.length} customers, ${CUSTOMERS.reduce((n, c) => n + c.dogs.length, 0)} dogs and ${created_count} bookings.`
  );
  console.log(`Today is ${today}. Start with "npm start".`);
}

main().catch((err) => {
  console.error('Seed failed:', err.message);
  process.exit(1);
});
