'use strict';

/**
 * Supabase backend — talks to PostgREST over HTTPS.
 *
 * Deliberately uses fetch rather than @supabase/supabase-js: new-style
 * `sb_secret_…` keys must be sent in the `apikey` header only, and the client
 * library also sets `Authorization: Bearer <key>`, which those keys reject.
 *
 * The service key bypasses Row Level Security, so this module must only ever
 * be loaded server-side.
 */

const s = require('./shape');

const BASE = `${(process.env.SUPABASE_URL || '').replace(/\/+$/, '')}/rest/v1`;
const KEY = process.env.SUPABASE_SERVICE_KEY || '';

class SupabaseError extends Error {
  constructor(status, payload) {
    super(payload?.message || `Supabase request failed (${status})`);
    this.status = status;
    this.code = payload?.code;
    this.details = payload?.details;
  }
}

function qs(params = {}) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) continue;
    p.append(k, String(v));
  }
  return p.toString();
}

async function rest(path, { method = 'GET', params, body, prefer, single } = {}) {
  const query = params ? `?${qs(params)}` : '';
  const headers = { apikey: KEY };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (prefer) headers.Prefer = prefer;

  const res = await fetch(`${BASE}/${path}${query}`, {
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
      data = text;
    }
  }

  if (!res.ok) throw new SupabaseError(res.status, data);

  if (single) {
    if (!Array.isArray(data) || data.length === 0) return null;
    return data[0];
  }
  return data;
}

/** Flatten dog + customer details onto booking rows, matching BOOKING_SELECT. */
async function hydrate(rows) {
  if (!rows || !rows.length) return [];
  const dogIds = [...new Set(rows.map((r) => r.dog_id).filter((v) => v != null))];
  const customerIds = [...new Set(rows.map((r) => r.customer_id).filter((v) => v != null))];

  const [dogs, customers] = await Promise.all([
    dogIds.length
      ? rest('dogs', { params: { select: '*', id: `in.(${dogIds.join(',')})` } })
      : [],
    customerIds.length
      ? rest('customers', { params: { select: '*', id: `in.(${customerIds.join(',')})` } })
      : [],
  ]);

  const dmap = new Map(dogs.map((d) => [Number(d.id), d]));
  const cmap = new Map(customers.map((c) => [Number(c.id), c]));

  return rows.map((r) => {
    const d = dmap.get(Number(r.dog_id)) || {};
    const c = cmap.get(Number(r.customer_id)) || {};
    return s.booking({
      ...r,
      dog_name: d.name,
      dog_breed: d.breed,
      dog_size: d.size,
      dog_notes: d.notes,
      customer_name: c.name,
      customer_phone: c.phone,
      customer_email: c.email,
    });
  });
}

const api = {
  driver: 'supabase',

  bookings: {
    async byId(id) {
      const rows = await rest('bookings', { params: { select: '*', id: `eq.${id}` } });
      const [row] = await hydrate(rows);
      return row || null;
    },

    async byCode(code) {
      const rows = await rest('bookings', { params: { select: 'id,code', code: `eq.${code}` } });
      return rows.length ? s.booking(rows[0]) : null;
    },

    async create(payload) {
      const now = new Date().toISOString();
      const body = {
        ...payload,
        payment_ref: payload.payment_ref ?? null,
        hold_expires_at: payload.hold_expires_at ?? null,
        reminder_due_at: payload.reminder_due_at ?? null,
        reminder_sent_at: payload.reminder_sent_at ?? null,
        notes: payload.notes ?? null,
        source: payload.source ?? 'online',
        created_at: now,
        updated_at: now,
      };
      const rows = await rest('bookings', {
        method: 'POST',
        body,
        prefer: 'return=representation',
      });
      return this.byId(Number(rows[0].id));
    },

    async update(id, patch) {
      const rows = await rest('bookings', {
        method: 'PATCH',
        params: { id: `eq.${id}` },
        body: { ...patch, updated_at: new Date().toISOString() },
        prefer: 'return=representation',
      });
      if (!rows.length) return null;
      return this.byId(Number(rows[0].id));
    },

    async listByCustomer(customerId) {
      const rows = await rest('bookings', {
        params: { select: '*', customer_id: `eq.${customerId}`, order: 'date.desc,start_min.asc' },
      });
      return hydrate(rows);
    },

    async listByDate(date, { includeExpired = false } = {}) {
      const params = { select: '*', date: `eq.${date}`, order: 'start_min.asc' };
      if (!includeExpired) params.status = 'neq.expired';
      return hydrate(await rest('bookings', { params }));
    },

    /**
     * Search is done in JS: PostgREST cannot filter across joined tables in a
     * single request, and a salon diary is small enough that this is simpler
     * and faster than a round trip per term.
     */
    async search({ q = '', status = '', limit = 300 } = {}) {
      const rows = await rest('bookings', {
        params: {
          select: '*',
          status: 'neq.expired',
          order: 'date.desc,start_min.asc',
          limit: 500,
        },
      });
      let list = await hydrate(rows);

      if (status && ['confirmed', 'completed', 'no_show', 'cancelled', 'pending'].includes(status)) {
        list = list.filter((b) => b.status === status);
      }

      if (q) {
        const needle = q.toLowerCase();
        const digits = q.replace(/\D/g, '');
        list = list.filter((b) =>
          (b.customer_name || '').toLowerCase().includes(needle) ||
          (b.dog_name || '').toLowerCase().includes(needle) ||
          (digits ? (b.customer_phone || '').replace(/\D/g, '').includes(digits) : false) ||
          (b.code || '').toLowerCase().includes(needle)
        );
      }

      return list.slice(0, limit);
    },

    /** Minimal rows for the availability calculation. */
    async activeOnDate(date) {
      const now = new Date().toISOString();
      const cols = 'id,start_min,end_min,status,hold_expires_at';
      const [settled, held] = await Promise.all([
        rest('bookings', {
          params: { select: cols, date: `eq.${date}`, status: 'in.(confirmed,completed)' },
        }),
        rest('bookings', {
          params: { select: cols, date: `eq.${date}`, status: 'eq.pending', hold_expires_at: `gt.${now}` },
        }),
      ]);
      return [...settled, ...held];
    },

    async expireHolds() {
      const now = new Date().toISOString();
      const rows = await rest('bookings', {
        method: 'PATCH',
        params: {
          status: 'eq.pending',
          payment_status: 'eq.unpaid',
          hold_expires_at: `lte.${now}`,
        },
        body: { status: 'expired', updated_at: now },
        prefer: 'return=representation',
      });
      return rows.length;
    },

    /** A customer going back and forth in checkout shouldn't stack up holds. */
    async expireHoldsForCustomer(customerId) {
      const rows = await rest('bookings', {
        method: 'PATCH',
        params: { customer_id: `eq.${customerId}`, status: 'eq.pending', payment_status: 'eq.unpaid' },
        body: { status: 'expired', updated_at: new Date().toISOString() },
        prefer: 'return=representation',
      });
      return rows.length;
    },

    /**
     * Compare-and-swap in one request: the filters double as guards, so the
     * update only lands if the row is still pending and the hold is live.
     * Returns null when the guard fails.
     */
    async confirmPayment(id, paymentRef) {
      const now = new Date().toISOString();
      const rows = await rest('bookings', {
        method: 'PATCH',
        params: {
          id: `eq.${id}`,
          status: 'eq.pending',
          hold_expires_at: `gt.${now}`,
        },
        body: {
          status: 'confirmed',
          payment_status: 'paid',
          payment_ref: paymentRef,
          hold_expires_at: null,
          updated_at: now,
        },
        prefer: 'return=representation',
      });
      if (!rows.length) return null;
      return this.byId(Number(rows[0].id));
    },

    // Stripe has already been asked whether the money arrived, so the hold
    // clock is irrelevant here — only "still pending" is enforced. Without this,
    // a slow card entry could expire the hold after the customer paid.
    async confirmPaid(id, paymentRef) {
      const now = new Date().toISOString();
      const rows = await rest('bookings', {
        method: 'PATCH',
        params: { id: `eq.${id}`, status: 'eq.pending' },
        body: {
          status: 'confirmed',
          payment_status: 'paid',
          payment_ref: paymentRef,
          hold_expires_at: null,
          updated_at: now,
        },
        prefer: 'return=representation',
      });
      if (!rows.length) return null;
      return this.byId(Number(rows[0].id));
    },

    // Checkout gives the customer minutes on Stripe's page; keep the slot.
    async extendHold(id, minutes) {
      const until = new Date(Date.now() + minutes * 60000).toISOString();
      const rows = await rest('bookings', {
        method: 'PATCH',
        params: { id: `eq.${id}`, status: 'eq.pending' },
        body: { hold_expires_at: until, updated_at: new Date().toISOString() },
        prefer: 'return=representation',
      });
      return rows.length ? this.byId(Number(rows[0].id)) : null;
    },

    async dueReminders() {
      const now = new Date().toISOString();
      const rows = await rest('bookings', {
        params: {
          select: '*',
          status: 'eq.confirmed',
          reminder_sent_at: 'is.null',
          reminder_due_at: `lte.${now}`,
        },
      });
      return hydrate(rows);
    },

    async markReminderSent(id) {
      const now = new Date().toISOString();
      await rest('bookings', {
        method: 'PATCH',
        params: { id: `eq.${id}` },
        body: { reminder_sent_at: now, updated_at: now },
        prefer: 'return=minimal',
      });
    },

    async listAll() {
      const rows = await rest('bookings', { params: { select: '*' } });
      return hydrate(rows);
    },
  },

  customers: {
    async byPhoneKey(key) {
      const rows = await rest('customers', { params: { select: '*', phone_key: `eq.${key}` } });
      return rows.length ? s.customer(rows[0]) : null;
    },

    async byId(id) {
      const rows = await rest('customers', { params: { select: '*', id: `eq.${id}` } });
      return rows.length ? s.customer(rows[0]) : null;
    },

    async upsert({ name, phone, phoneKey, email }) {
      const existing = await this.byPhoneKey(phoneKey);
      if (existing) {
        const patch = { name };
        if (email) patch.email = email;
        const rows = await rest('customers', {
          method: 'PATCH',
          params: { id: `eq.${existing.id}` },
          body: patch,
          prefer: 'return=representation',
        });
        return s.customer(rows[0]);
      }
      const rows = await rest('customers', {
        method: 'POST',
        body: { name, phone: String(phone).trim(), phone_key: phoneKey, email: email || null },
        prefer: 'return=representation',
      });
      return s.customer(rows[0]);
    },

    async listAll() {
      const rows = await rest('customers', { params: { select: '*', order: 'name.asc' } });
      return rows.map(s.customer);
    },

    async byEmail(email) {
      if (!email) return null;
      const rows = await rest('customers', {
        params: { select: '*', email: `ilike.${email}` },
      });
      return rows.length ? s.customer(rows[0]) : null;
    },

    async byUserId(userId) {
      if (!userId) return null;
      try {
        const rows = await rest('customers', { params: { select: '*', user_id: `eq.${userId}` } });
        return rows.length ? s.customer(rows[0]) : null;
      } catch (_) {
        return null; // column not added yet
      }
    },

    /** Best-effort link between an auth user and their customer row. */
    async linkUser(customerId, userId) {
      if (!customerId || !userId) return;
      try {
        await rest('customers', {
          method: 'PATCH',
          params: { id: `eq.${customerId}` },
          body: { user_id: userId },
          prefer: 'return=minimal',
        });
      } catch (_) {
        /* column not present yet — email matching still works */
      }
    },
  },

  dogs: {
    async listAll() {
      const rows = await rest('dogs', { params: { select: '*', order: 'name.asc' } });
      return rows.map(s.dog);
    },

    async byIds(ids) {
      if (!ids.length) return [];
      const rows = await rest('dogs', { params: { select: '*', id: `in.(${ids.join(',')})` } });
      return rows.map(s.dog);
    },

    async upsert(customerId, { name, breed, size, notes }) {
      const found = await rest('dogs', {
        params: { select: '*', customer_id: `eq.${customerId}`, name: `ilike.${name}` },
      });
      const existing = found[0];

      if (existing) {
        const patch = {};
        if (breed) patch.breed = breed;
        if (size) patch.size = size;
        if (notes) patch.notes = notes;
        if (!Object.keys(patch).length) return s.dog(existing);
        const rows = await rest('dogs', {
          method: 'PATCH',
          params: { id: `eq.${existing.id}` },
          body: patch,
          prefer: 'return=representation',
        });
        return s.dog(rows[0]);
      }

      const rows = await rest('dogs', {
        method: 'POST',
        body: {
          customer_id: customerId,
          name,
          breed: breed || null,
          size: size || null,
          notes: notes || null,
        },
        prefer: 'return=representation',
      });
      return s.dog(rows[0]);
    },
  },

  messages: {
    async add({ bookingId, phone, body, kind }) {
      await rest('messages', {
        method: 'POST',
        body: { booking_id: bookingId ?? null, phone, body, kind },
        prefer: 'return=minimal',
      });
    },

    async recent(limit = 100) {
      const rows = await rest('messages', {
        params: { select: '*', order: 'id.desc', limit },
      });
      if (!rows.length) return [];

      const bookingIds = [...new Set(rows.map((m) => m.booking_id).filter((v) => v != null))];
      const bookings = bookingIds.length
        ? await rest('bookings', { params: { select: 'id,code,dog_id', id: `in.(${bookingIds.join(',')})` } })
        : [];
      const bmap = new Map(bookings.map((b) => [Number(b.id), b]));

      const dogIds = [...new Set(bookings.map((b) => b.dog_id).filter((v) => v != null))];
      const dogs = dogIds.length
        ? await rest('dogs', { params: { select: 'id,name', id: `in.(${dogIds.join(',')})` } })
        : [];
      const dmap = new Map(dogs.map((d) => [Number(d.id), d]));

      return rows.map((m) => {
        const b = bmap.get(Number(m.booking_id));
        const d = b ? dmap.get(Number(b.dog_id)) : null;
        return s.message({ ...m, code: b?.code ?? null, dog_name: d?.name ?? null });
      });
    },
  },

  admin: {
    async resetAll() {
      // Children first — bookings reference dogs and customers.
      for (const table of ['messages', 'bookings', 'dogs', 'customers']) {
        await rest(table, {
          method: 'DELETE',
          params: { id: 'gt.0' },
          prefer: 'return=minimal',
        });
      }
    },
  },
};

module.exports = api;
module.exports.SupabaseError = SupabaseError;
