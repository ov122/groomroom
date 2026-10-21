'use strict';

const store = require('./store');
const { todayStr } = require('./dates');
const cfg = require('./services');

function toMin(t) {
  const [h, m] = String(t).split(':').map(Number);
  return h * 60 + m;
}

function toTime(min) {
  return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
}

function isOpen(dateStr) {
  const weekday = new Date(`${dateStr}T12:00:00`).getDay();
  return !cfg.CLOSED_WEEKDAYS.includes(weekday);
}

/** Bookings that still own their slot right now (holds expire after 10 min). */
async function activeBookings(dateStr) {
  return store.bookings.activeOnDate(dateStr);
}

/** Pure: given the day's active rows, does this window clash? */
function slotBlocked(dateStr, startMin, duration, rows) {
  const endMin = startMin + duration;
  return rows.some(
    (r) => startMin < r.end_min + cfg.BUFFER_MIN && r.start_min < endMin + cfg.BUFFER_MIN
  );
}

/** Convenience: fetch the day, then test the window. */
async function isFree(dateStr, startMin, duration) {
  const rows = await activeBookings(dateStr);
  return !slotBlocked(dateStr, startMin, duration, rows);
}

async function availableSlots(dateStr, service, now = new Date()) {
  if (!isOpen(dateStr)) return [];
  const rows = await activeBookings(dateStr);
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const isToday = dateStr === todayStr(now);
  const slots = [];

  for (let start = cfg.OPEN_MIN; start + service.duration <= cfg.CLOSE_MIN; start += cfg.SLOT_STEP) {
    if (isToday && start < nowMin + cfg.LEAD_MIN) continue;
    if (!slotBlocked(dateStr, start, service.duration, rows)) {
      slots.push({ start: toTime(start), end: toTime(start + service.duration) });
    }
  }
  return slots;
}

function appointmentDate(dateStr, start) {
  return new Date(`${dateStr}T${start}:00`);
}

function msUntil(dateStr, start) {
  return appointmentDate(dateStr, start).getTime() - Date.now();
}

module.exports = {
  toMin,
  toTime,
  isOpen,
  activeBookings,
  slotBlocked,
  isFree,
  availableSlots,
  appointmentDate,
  msUntil,
};
