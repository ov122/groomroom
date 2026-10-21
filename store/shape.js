'use strict';

/**
 * Normalises rows coming out of either backend so the rest of the app sees one
 * shape.
 *
 * SQLite hands back  start_time = '12:00'   created_at = '2026-10-20T06:00:00.000Z'
 * Postgres hands back start_time = '12:00:00' created_at = '2026-10-20T06:00:00.818+00:00'
 *
 * Everything downstream (string comparisons on hold_expires_at, display
 * formatting, `hold_expires_at <= nowIso()`) assumes the second form is an ISO
 * string ending in Z, and the first is HH:MM.
 */

function hhmm(value) {
  if (!value) return value;
  const s = String(value);
  // '12:00:00' -> '12:00'  |  '9:05' -> '09:05'
  const m = s.match(/^(\d{1,2}):(\d{2})/);
  return m ? `${String(m[1]).padStart(2, '0')}:${m[2]}` : s;
}

function iso(value) {
  if (!value) return value;
  if (value instanceof Date) return value.toISOString();
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value : d.toISOString();
}

function dateOnly(value) {
  if (!value) return value;
  const s = String(value);
  const m = s.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : s;
}

function num(value) {
  return value == null ? value : Number(value);
}

/** A booking row row, with the joined dog/customer columns flattened in. */
function booking(row) {
  if (!row) return null;
  return {
    ...row,
    id: num(row.id),
    customer_id: num(row.customer_id),
    dog_id: num(row.dog_id),
    price_cents: num(row.price_cents),
    duration_min: num(row.duration_min),
    start_min: num(row.start_min),
    end_min: num(row.end_min),
    deposit_cents: num(row.deposit_cents),
    date: dateOnly(row.date),
    start_time: hhmm(row.start_time),
    end_time: hhmm(row.end_time),
    hold_expires_at: row.hold_expires_at ? iso(row.hold_expires_at) : null,
    reminder_due_at: row.reminder_due_at ? iso(row.reminder_due_at) : null,
    reminder_sent_at: row.reminder_sent_at ? iso(row.reminder_sent_at) : null,
    created_at: iso(row.created_at),
    updated_at: iso(row.updated_at),
  };
}

function customer(row) {
  if (!row) return null;
  return { ...row, id: num(row.id), created_at: iso(row.created_at) };
}

function dog(row) {
  if (!row) return null;
  return { ...row, id: num(row.id), customer_id: num(row.customer_id), created_at: iso(row.created_at) };
}

function message(row) {
  if (!row) return null;
  return { ...row, id: num(row.id), booking_id: row.booking_id == null ? null : num(row.booking_id), created_at: iso(row.created_at) };
}

module.exports = { hhmm, iso, dateOnly, num, booking, customer, dog, message };
