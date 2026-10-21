'use strict';

/**
 * SQLite backend — the original behaviour, preserved.
 * Used when Supabase credentials are missing, so the app runs offline.
 */

const { db, nowIso } = require('../db');
const s = require('./shape');

const BOOKING_SELECT = `
  SELECT b.*, d.name AS dog_name, d.breed AS dog_breed, d.size AS dog_size, d.notes AS dog_notes,
         c.name AS customer_name, c.phone AS customer_phone, c.email AS customer_email
  FROM bookings b
  JOIN dogs d ON d.id = b.dog_id
  JOIN customers c ON c.id = b.customer_id
`;

const one = (sql, ...params) => db.prepare(sql).get(...params);
const all = (sql, ...params) => db.prepare(sql).all(...params);
const run = (sql, ...params) => db.prepare(sql).run(...params);

module.exports = {
  driver: 'sqlite',

  bookings: {
    async byId(id) {
      return s.booking(one(`${BOOKING_SELECT} WHERE b.id = ?`, id));
    },

    async byCode(code) {
      const row = one('SELECT id FROM bookings WHERE code = ?', code);
      return row ? s.booking(row) : null;
    },

    async create(payload) {
      const now = nowIso();
      const info = run(
        `INSERT INTO bookings
          (code, customer_id, dog_id, service_id, service_name, price_cents, duration_min,
           date, start_time, end_time, start_min, end_min, status, deposit_cents, payment_status,
           payment_ref, hold_expires_at, reminder_due_at, reminder_sent_at, notes, source, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        payload.code,
        payload.customer_id,
        payload.dog_id,
        payload.service_id,
        payload.service_name,
        payload.price_cents,
        payload.duration_min,
        payload.date,
        payload.start_time,
        payload.end_time,
        payload.start_min,
        payload.end_min,
        payload.status,
        payload.deposit_cents,
        payload.payment_status,
        payload.payment_ref ?? null,
        payload.hold_expires_at ?? null,
        payload.reminder_due_at ?? null,
        payload.reminder_sent_at ?? null,
        payload.notes ?? null,
        payload.source ?? 'online',
        now,
        now
      );
      return this.byId(info.lastInsertRowid);
    },

    async update(id, patch) {
      const fields = [];
      const values = [];
      for (const [k, v] of Object.entries(patch)) {
        fields.push(`${k} = ?`);
        values.push(v);
      }
      fields.push('updated_at = ?');
      values.push(nowIso(), id);
      run(`UPDATE bookings SET ${fields.join(', ')} WHERE id = ?`, ...values);
      return this.byId(id);
    },

    async listByCustomer(customerId) {
      return all(`${BOOKING_SELECT} WHERE b.customer_id = ? ORDER BY b.date DESC, b.start_min ASC`, customerId)
        .map(s.booking);
    },

    async listByDate(date, { includeExpired = false } = {}) {
      const sql = includeExpired
        ? `${BOOKING_SELECT} WHERE b.date = ? ORDER BY b.start_min ASC`
        : `${BOOKING_SELECT} WHERE b.date = ? AND b.status != 'expired' ORDER BY b.start_min ASC`;
      return all(sql, date).map(s.booking);
    },

    async search({ q = '', status = '', limit = 300 } = {}) {
      let sql = `${BOOKING_SELECT} WHERE b.status != 'expired'`;
      const params = [];
      if (q) {
        sql += ' AND (c.name LIKE ? OR d.name LIKE ? OR c.phone_key LIKE ? OR b.code LIKE ?)';
        const like = `%${q}%`;
        params.push(like, like, `%${q.replace(/\D/g, '') || q}%`, `%${q.toUpperCase()}%`);
      }
      if (['confirmed', 'completed', 'no_show', 'cancelled', 'pending'].includes(status)) {
        sql += ' AND b.status = ?';
        params.push(status);
      }
      sql += ' ORDER BY b.date DESC, b.start_min ASC LIMIT ?';
      params.push(limit);
      return all(sql, ...params).map(s.booking);
    },

    /** Minimal rows for the availability calculation. */
    async activeOnDate(date) {
      return all(
        `SELECT id, start_min, end_min, status, hold_expires_at
         FROM bookings
         WHERE date = ?
           AND (status IN ('confirmed', 'completed')
                OR (status = 'pending' AND hold_expires_at > ?))`,
        date,
        nowIso()
      );
    },

    async expireHolds() {
      const info = run(
        `UPDATE bookings SET status = 'expired', updated_at = ?
         WHERE status = 'pending' AND payment_status = 'unpaid'
           AND hold_expires_at IS NOT NULL AND hold_expires_at <= ?`,
        nowIso(),
        nowIso()
      );
      return info.changes;
    },

    /** A customer going back and forth in checkout shouldn't stack up holds. */
    async expireHoldsForCustomer(customerId) {
      const info = run(
        `UPDATE bookings SET status = 'expired', updated_at = ?
         WHERE customer_id = ? AND status = 'pending' AND payment_status = 'unpaid'`,
        nowIso(),
        customerId
      );
      return info.changes;
    },

    /**
     * Compare-and-swap: only confirms if the row is *still* pending and the
     * hold has not lapsed. Returns null when the guard fails, so two tabs
     * racing on the same hold cannot both take the deposit.
     */
    async confirmPayment(id, paymentRef) {
      const now = nowIso();
      const info = run(
        `UPDATE bookings
         SET status = 'confirmed', payment_status = 'paid', payment_ref = ?,
             hold_expires_at = NULL, updated_at = ?
         WHERE id = ? AND status = 'pending' AND hold_expires_at > ?`,
        paymentRef,
        now,
        id,
        now
      );
      return info.changes === 1 ? this.byId(id) : null;
    },

    // Same contract as the Supabase backend: payment already verified upstream,
    // so only the pending status matters.
    async confirmPaid(id, paymentRef) {
      const now = nowIso();
      const info = run(
        `UPDATE bookings
         SET status = 'confirmed', payment_status = 'paid', payment_ref = ?,
             hold_expires_at = NULL, updated_at = ?
         WHERE id = ? AND status = 'pending'`,
        paymentRef,
        now,
        id
      );
      return info.changes === 1 ? this.byId(id) : null;
    },

    async extendHold(id, minutes) {
      const until = new Date(Date.now() + minutes * 60000).toISOString();
      const info = run(
        `UPDATE bookings SET hold_expires_at = ?, updated_at = ?
         WHERE id = ? AND status = 'pending'`,
        until,
        nowIso(),
        id
      );
      return info.changes === 1 ? this.byId(id) : null;
    },

    async dueReminders() {
      return all(
        `${BOOKING_SELECT}
         WHERE b.status = 'confirmed' AND b.reminder_sent_at IS NULL
           AND b.reminder_due_at IS NOT NULL AND b.reminder_due_at <= ?`,
        nowIso()
      ).map(s.booking);
    },

    async markReminderSent(id) {
      run('UPDATE bookings SET reminder_sent_at = ?, updated_at = ? WHERE id = ?', nowIso(), nowIso(), id);
    },

    async listAll() {
      return all(`${BOOKING_SELECT}`).map(s.booking);
    },
  },

  customers: {
    async byPhoneKey(key) {
      return s.customer(one('SELECT * FROM customers WHERE phone_key = ?', key));
    },

    async byId(id) {
      return s.customer(one('SELECT * FROM customers WHERE id = ?', id));
    },

    async upsert({ name, phone, phoneKey, email }) {
      const existing = one('SELECT * FROM customers WHERE phone_key = ?', phoneKey);
      if (existing) {
        run('UPDATE customers SET name = ?, email = COALESCE(?, email) WHERE id = ?', name, email || null, existing.id);
        return this.byId(existing.id);
      }
      const info = run(
        'INSERT INTO customers (name, phone, phone_key, email, created_at) VALUES (?, ?, ?, ?, ?)',
        name,
        String(phone).trim(),
        phoneKey,
        email || null,
        nowIso()
      );
      return this.byId(info.lastInsertRowid);
    },

    async listAll() {
      return all('SELECT * FROM customers ORDER BY name COLLATE NOCASE').map(s.customer);
    },

    async byEmail(email) {
      if (!email) return null;
      return s.customer(one('SELECT * FROM customers WHERE lower(email) = lower(?)', email));
    },

    async byUserId(userId) {
      if (!userId) return null;
      try {
        return s.customer(one('SELECT * FROM customers WHERE user_id = ?', userId));
      } catch (_) {
        return null; // older database without the column
      }
    },

    /** Best-effort link between an auth user and their customer row. */
    async linkUser(customerId, userId) {
      if (!customerId || !userId) return;
      try {
        run('UPDATE customers SET user_id = ? WHERE id = ?', userId, customerId);
      } catch (_) {
        /* column not present yet — email matching still works */
      }
    },
  },

  dogs: {
    async listAll() {
      return all('SELECT * FROM dogs ORDER BY name COLLATE NOCASE').map(s.dog);
    },

    async byIds(ids) {
      if (!ids.length) return [];
      return all(`SELECT * FROM dogs WHERE id IN (${ids.map(() => '?').join(',')})`, ...ids).map(s.dog);
    },

    async upsert(customerId, { name, breed, size, notes }) {
      const existing = one(
        'SELECT * FROM dogs WHERE customer_id = ? AND lower(name) = lower(?)',
        customerId,
        name
      );
      if (existing) {
        run(
          'UPDATE dogs SET breed = COALESCE(?, breed), size = COALESCE(?, size), notes = COALESCE(?, notes) WHERE id = ?',
          breed || null,
          size || null,
          notes || null,
          existing.id
        );
        return s.dog(one('SELECT * FROM dogs WHERE id = ?', existing.id));
      }
      const info = run(
        'INSERT INTO dogs (customer_id, name, breed, size, notes, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        customerId,
        name,
        breed || null,
        size || null,
        notes || null,
        nowIso()
      );
      return s.dog(one('SELECT * FROM dogs WHERE id = ?', info.lastInsertRowid));
    },
  },

  messages: {
    async add({ bookingId, phone, body, kind }) {
      run(
        'INSERT INTO messages (booking_id, phone, body, kind, created_at) VALUES (?, ?, ?, ?, ?)',
        bookingId,
        phone,
        body,
        kind,
        nowIso()
      );
    },

    async recent(limit = 100) {
      return all(
        `SELECT m.*, b.code, d.name AS dog_name
         FROM messages m
         LEFT JOIN bookings b ON b.id = m.booking_id
         LEFT JOIN dogs d ON d.id = b.dog_id
         ORDER BY m.id DESC LIMIT ?`,
        limit
      ).map(s.message);
    },
  },

  admin: {
    async resetAll() {
      db.exec('DELETE FROM messages; DELETE FROM bookings; DELETE FROM dogs; DELETE FROM customers;');
      try {
        db.exec('DELETE FROM sqlite_sequence;');
      } catch (_) {
        /* table may not exist */
      }
    },
  },
};
