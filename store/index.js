'use strict';

/**
 * The data layer the app talks to.
 *
 * Two backends, one async interface:
 *   supabase — used when SUPABASE_URL + SUPABASE_SERVICE_KEY are set in .env
 *   sqlite   — the original local file, used otherwise so the app runs offline
 *
 * server.js and availability.js only ever import this module, so switching
 * backends needs no other change.
 */

require('../env');

const hasSupabase = Boolean(
  (process.env.SUPABASE_URL || '').trim() && (process.env.SUPABASE_SERVICE_KEY || '').trim()
);

const backend = hasSupabase ? require('./supabase') : require('./sqlite');

/** Customer list with the numbers shown on the owner dashboard. */
async function customersWithStats() {
  const [customers, dogs, bookings] = await Promise.all([
    backend.customers.listAll(),
    backend.dogs.listAll(),
    backend.bookings.listAll(),
  ]);

  const live = bookings.filter((b) => b.status !== 'expired');

  return {
    customers: customers.map((c) => {
      const mine = live.filter((b) => b.customer_id === c.id);
      const completed = mine.filter((b) => b.status === 'completed');
      const visits = mine.filter((b) => b.status === 'completed' || b.status === 'confirmed');
      const lastVisit = visits.map((b) => b.date).sort().pop() || null;

      return {
        id: c.id,
        name: c.name,
        phone: c.phone,
        email: c.email,
        booking_count: mine.length,
        spent_cents: completed.reduce((sum, b) => sum + b.price_cents, 0),
        last_visit: lastVisit,
        dogs: dogs
          .filter((d) => d.customer_id === c.id)
          .map((d) => ({ id: d.id, name: d.name, breed: d.breed, size: d.size, notes: d.notes })),
      };
    }),
  };
}

module.exports = {
  driver: backend.driver,
  bookings: backend.bookings,
  customers: { ...backend.customers, withStats: customersWithStats },
  dogs: backend.dogs,
  messages: backend.messages,
  admin: backend.admin,
};
