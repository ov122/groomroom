/* Shared helpers for GroomRoom pages */
(function () {
  'use strict';

  const STATUS_LABELS = {
    confirmed: 'Confirmed',
    pending: 'Pending',
    completed: 'Completed',
    no_show: 'No-show',
    cancelled: 'Cancelled',
    paid: 'Paid',
    unpaid: 'Unpaid',
    refunded: 'Refunded',
    expired: 'Expired',
  };

  function money(cents) {
    if (cents == null) return '—';
    const dollars = cents / 100;
    return dollars % 1 === 0 ? `$${dollars}` : `$${dollars.toFixed(2)}`;
  }

  function dateObj(dateStr) {
    return new Date(`${dateStr}T12:00:00`);
  }

  function prettyDate(dateStr, opts = {}) {
    return dateObj(dateStr).toLocaleDateString('en-US', {
      weekday: opts.weekday === false ? undefined : 'short',
      month: 'short',
      day: 'numeric',
      year: opts.year ? 'numeric' : undefined,
    });
  }

  function longDate(dateStr) {
    return dateObj(dateStr).toLocaleDateString('en-US', {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
    });
  }

  function prettyTime(time) {
    if (!time) return '';
    const [h, m] = String(time).split(':').map(Number);
    const ampm = h >= 12 ? 'PM' : 'AM';
    return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${ampm}`;
  }

  function isoToday(offset = 0) {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    const y = d.getFullYear();
    const mo = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${mo}-${day}`;
  }

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }

  function statusPill(status) {
    const label = STATUS_LABELS[status] || status;
    return `<span class="status ${esc(status)}">${esc(label)}</span>`;
  }

  function phoneDigits(value) {
    return String(value || '').replace(/\D/g, '');
  }

  async function api(url, options = {}) {
    const headers = { 'content-type': 'application/json', ...(options.headers || {}) };
    const res = await fetch(url, { ...options, headers });
    let data = {};
    try { data = await res.json(); } catch (_) { /* no body */ }
    if (!res.ok) {
      const err = new Error(data.error || 'Something went wrong. Please try again.');
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  const store = (() => {
    try {
      const s = window.sessionStorage;
      s.setItem('__gr_probe', '1');
      s.removeItem('__gr_probe');
      return s;
    } catch (_) {
      const mem = Object.create(null);
      return {
        getItem: (k) => (k in mem ? mem[k] : null),
        setItem: (k, v) => { mem[k] = String(v); },
        removeItem: (k) => { delete mem[k]; },
      };
    }
  })();

  function ownerApi(url, options = {}) {
    const pin = store.getItem('gr_owner_pin') || '';
    return api(url, { ...options, headers: { 'x-owner-pin': pin } });
  }

  function toast(message, type = 'ok') {
    let stack = document.querySelector('.toast-stack');
    if (!stack) {
      stack = document.createElement('div');
      stack.className = 'toast-stack';
      document.body.appendChild(stack);
    }
    const el = document.createElement('div');
    el.className = `toast ${type === 'error' ? 'error' : ''}`;
    el.textContent = message;
    stack.appendChild(el);
    setTimeout(() => {
      el.style.transition = 'opacity .3s ease';
      el.style.opacity = '0';
      setTimeout(() => el.remove(), 320);
    }, 3400);
  }

  function openModal(target) {
    const el = typeof target === 'string' ? document.getElementById(target) : target;
    if (!el) return;
    el.classList.add('open');
    document.body.style.overflow = 'hidden';
    const focusable = el.querySelector('input, select, button');
    if (focusable) setTimeout(() => focusable.focus(), 60);
  }

  function closeModal(target) {
    const el = typeof target === 'string' ? document.getElementById(target) : target;
    if (!el) return;
    el.classList.remove('open');
    document.body.style.overflow = '';
  }

  document.addEventListener('click', (e) => {
    const closer = e.target.closest('[data-close-modal]');
    if (closer) closeModal(closer.closest('.modal-backdrop'));
    if (e.target.classList.contains('modal-backdrop')) closeModal(e.target);
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      document.querySelectorAll('.modal-backdrop.open').forEach((m) => closeModal(m));
    }
  });

  function debounce(fn, ms = 250) {
    let t;
    return (...args) => {
      clearTimeout(t);
      t = setTimeout(() => fn(...args), ms);
    };
  }

  function formatCard(value) {
    const digits = String(value).replace(/\D/g, '').slice(0, 16);
    return digits.replace(/(\d{4})(?=\d)/g, '$1 ');
  }

  function formatExpiry(value) {
    const digits = String(value).replace(/\D/g, '').slice(0, 4);
    if (digits.length <= 2) return digits;
    return `${digits.slice(0, 2)}/${digits.slice(2)}`;
  }

  // ------------------------------------------------------------ accounts

  /**
   * Supabase sends people back with `#error=...&error_code=otp_expired` when a
   * magic link is stale or already used. Without this the browser just sits on
   * a blank page wondering what happened.
   */
  function catchAuthError() {
    const hash = (location.hash || '').replace(/^#/, '');
    const search = (location.search || '').replace(/^\?/, '');
    const source = hash.includes('error=') ? hash : search.includes('error=') ? search : '';
    if (!source) return false;

    let params;
    try { params = new URLSearchParams(source); } catch (_) { return false; }
    const code = params.get('error_code') || params.get('error') || '';
    const desc = (params.get('error_description') || '').replace(/\+/g, ' ');

    const expired = /otp_expired|expired|invalid/i.test(`${code} ${desc}`);

    // Strip the ugly fragment so a refresh doesn't replay it.
    history.replaceState(null, '', location.pathname + location.search.replace(/[?&](error|error_code|error_description)=[^&]*/g, ''));

    if (location.pathname === '/login.html') {
      const box = document.getElementById('auth-notice');
      if (box) {
        box.hidden = false;
        box.innerHTML = expired
          ? '<b>That sign-in link has expired.</b> Links can only be used once and last about an hour. Ask for a new code below.'
          : '<b>That sign-in didn’t work.</b> Ask for a new code below.';
      }
      return true;
    }

    location.replace('/login.html?expired=1');
    return true;
  }

  document.addEventListener('DOMContentLoaded', catchAuthError);


  function initials(name, email) {
    const source = (name || email || '?').trim();
    const parts = source.split(/[\s@.]+/).filter(Boolean);
    return ((parts[0] || '?')[0] + (parts[1] || '')[0] || '').toUpperCase().slice(0, 2);
  }

  async function me() {
    try {
      return await api('/api/auth/me');
    } catch (_) {
      return { signedIn: false, providers: {} };
    }
  }

  async function logout() {
    try {
      await api('/api/auth/logout', { method: 'POST' });
    } catch (_) {
      /* clearing the cookie client-side is enough */
    }
    location.href = '/';
  }

  /**
   * Fills a nav slot with either "Log in" or the signed-in chip.
   * Usage: <span data-account></span>
   */
  async function mountAccount(selector = '[data-account]') {
    const slots = document.querySelectorAll(selector);
    if (!slots.length) return null;

    const session = await me();

    for (const slot of slots) {
      if (!session.signedIn) {
        slot.innerHTML = '<a class="nav-link" href="/login.html">Log in</a>';
        continue;
      }

      const label = session.customer ? session.customer.name : session.user.email.split('@')[0];
      const target = session.role === 'owner' ? '/dashboard.html' : '/portal.html';
      slot.innerHTML = `
        <a class="account-chip" href="${target}" title="${esc(session.user.email)}">
          <span class="avatar" aria-hidden="true">${esc(initials(session.customer && session.customer.name, session.user.email))}</span>
          <span class="who">${esc(label)}</span>
        </a>`;
    }
    return session;
  }

  window.GR = {
    STATUS_LABELS, money, prettyDate, longDate, prettyTime, isoToday, esc, statusPill,
    phoneDigits, api, ownerApi, toast, openModal, closeModal, debounce, formatCard, formatExpiry, store,
    me, logout, mountAccount, initials, catchAuthError,
  };
})();
