'use strict';

const SALON_PHONE = '555-0100';

const SERVICES = [
  {
    id: 'full',
    name: 'Full groom',
    blurb: 'Bath, haircut, blow-dry, nails and ears. The whole spa day.',
    duration: 90,
    price_cents: 8500,
    emoji: '✂️',
  },
  {
    id: 'bath',
    name: 'Bath & tidy',
    blurb: 'A good wash and dry, plus face and paw tidy-up.',
    duration: 60,
    price_cents: 5500,
    emoji: '🛁',
  },
  {
    id: 'nails',
    name: 'Nails & ears',
    blurb: 'Quick nail trim and ear clean. In and out in half an hour.',
    duration: 30,
    price_cents: 3500,
    emoji: '🐾',
  },
];

const SERVICE_BY_ID = Object.fromEntries(SERVICES.map((s) => [s.id, s]));

const DEPOSIT_CENTS = 3000; // flat $30 deposit, taken by Stripe Checkout at booking time

// Salon rules
const OPEN_MIN = 9 * 60; // 9:00
const CLOSE_MIN = 18 * 60; // 18:00
const SLOT_STEP = 30; // bookings start on the half hour
const BUFFER_MIN = 15; // breathing room between dogs
const LEAD_MIN = 60; // can't book a slot starting within the hour
const HOLD_MIN = 10; // slot held while the card is entered
const CANCEL_HOURS = 24; // free cancellation window
const CLOSED_WEEKDAYS = []; // open 7 days (add 0 for Sunday if Chis wants a day off)

module.exports = {
  SERVICES,
  SERVICE_BY_ID,
  DEPOSIT_CENTS,
  SALON_PHONE,
  OPEN_MIN,
  CLOSE_MIN,
  SLOT_STEP,
  BUFFER_MIN,
  LEAD_MIN,
  HOLD_MIN,
  CANCEL_HOURS,
  CLOSED_WEEKDAYS,
};
