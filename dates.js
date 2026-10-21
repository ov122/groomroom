'use strict';

/** Shared date helpers — no database dependency, safe in either backend mode. */

function nowIso() {
  return new Date().toISOString();
}

function todayStr(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function addDays(dateStr, n) {
  const d = new Date(`${dateStr}T12:00:00`);
  d.setDate(d.getDate() + n);
  return todayStr(d);
}

function isDateStr(s) {
  return (
    typeof s === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(s) &&
    !Number.isNaN(new Date(`${s}T12:00:00`).getTime())
  );
}

function startOfWeek(dateStr) {
  const d = new Date(`${dateStr}T12:00:00`);
  const shift = (d.getDay() + 6) % 7; // Monday = 0
  d.setDate(d.getDate() - shift);
  return todayStr(d);
}

module.exports = { nowIso, todayStr, addDays, isDateStr, startOfWeek };
