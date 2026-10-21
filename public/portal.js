/* GroomRoom — customer booking lookup and cancellation */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const state = { phone: '', customer: null, bookings: [], cancelTarget: null };

  const PAW = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><ellipse cx="12" cy="16.4" rx="4.4" ry="3.8"/><circle cx="6.3" cy="11.4" r="2.3"/><circle cx="10.1" cy="7.7" r="2.3"/><circle cx="14.9" cy="7.7" r="2.3"/><circle cx="18.7" cy="11.4" r="2.3"/></svg>';
  const CLOCK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';

  init();

  function init() {
    $('lookup-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const phone = $('lookup-phone').value.trim();
      if (GR.phoneDigits(phone).length < 7) return showError('Enter the mobile number you booked with.');
      search(phone);
    });

    $('use-demo').addEventListener('click', () => {
      $('lookup-phone').value = '555-0142';
      search('555-0142');
    });

    $('cancel-confirm').addEventListener('click', confirmCancel);
    $('bookings-groups').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-cancel-id]');
      if (btn) openCancel(Number(btn.dataset.cancelId));
    });

    $('logout-btn').addEventListener('click', () => GR.logout());

    const param = new URLSearchParams(location.search).get('phone');
    if (param) {
      $('lookup-phone').value = param;
      search(param);
      return;
    }
    // A signed-in customer shouldn't have to type their own phone number.
    trySession();
  }

  async function trySession() {
    const session = await GR.me();
    if (!session.signedIn) return;

    $('lookup-zone').hidden = true;
    const bar = $('signed-in-bar');
    bar.hidden = false;
    $('account-name').textContent = session.customer ? session.customer.name : session.user.email;
    $('account-email').textContent = session.customer
      ? ` · ${session.customer.phone}`
      : ' · no bookings yet';

    if (session.role === 'owner') {
      const link = document.createElement('a');
      link.className = 'btn btn-secondary btn-sm';
      link.href = '/dashboard.html';
      link.textContent = 'Open the diary';
      bar.querySelector('.signed-in-actions').prepend(link);
    }

    try {
      const data = await GR.api('/api/me/bookings');
      state.phone = data.customer ? data.customer.phone : '';
      state.customer = data.customer || { name: session.user.email, phone: '' };
      state.bookings = data.bookings;
      render();
    } catch (err) {
      GR.toast(err.message, 'error');
    }
  }

  function showError(msg) {
    const el = $('lookup-error');
    el.textContent = msg;
    el.classList.remove('hidden');
  }

  async function search(phone) {
    $('lookup-error').classList.add('hidden');
    const btn = $('lookup-btn');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span>Looking';
    try {
      const data = await GR.api(`/api/bookings?phone=${encodeURIComponent(phone)}`);
      state.phone = phone;
      state.customer = data.customer;
      state.bookings = data.bookings;
      render();
      $('results').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) {
      showError(err.message);
      $('results').hidden = true;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Find bookings';
    }
  }

  const isUpcoming = (b) =>
    (b.status === 'confirmed' || b.status === 'pending') &&
    new Date(`${b.date}T${b.start_time}:00`).getTime() > Date.now();
  const key = (b) => `${b.date}T${b.start_time}`;

  function render() {
    const results = $('results');
    results.hidden = false;
    $('results-who').textContent = state.customer
      ? `${state.customer.name} · ${state.customer.phone}`
      : '';

    const upcoming = state.bookings.filter(isUpcoming).sort((a, b) => key(a).localeCompare(key(b)));
    const past = state.bookings.filter((b) => !isUpcoming(b)).sort((a, b) => key(b).localeCompare(key(a)));
    $('results-title').textContent = upcoming.length
      ? `${upcoming.length} upcoming groom${upcoming.length === 1 ? '' : 's'}`
      : 'No upcoming grooms';

    if (!state.bookings.length) {
      const signedIn = $('lookup-zone').hidden;
      $('bookings-groups').innerHTML = `
        <div class="empty">
          <h3>${signedIn ? 'No bookings yet' : 'Nothing under that number'}</h3>
          <p>${signedIn
            ? 'Your account is ready — book a groom and it will show up here.'
            : (state.customer ? 'No bookings on file for this number.' : "We couldn't find a booking with that number. Check it, or book your first groom.")}</p>
          <a class="btn btn-primary" href="/#book">Book a groom</a>
        </div>`;
      return;
    }

    let html = '<div class="group-label">Upcoming</div>';
    html += upcoming.length
      ? `<div class="bk-list">${upcoming.map((b) => card(b)).join('')}</div>`
      : `<div class="empty" style="padding:30px 0">
           <h3>All clear</h3>
           <p>Nothing booked right now — Chis has space this week.</p>
           <a class="btn btn-primary btn-sm" href="/#book">Book a groom</a>
         </div>`;
    if (past.length) {
      html += `<div class="group-label">Past &amp; cancelled</div><div class="bk-list">${past.map((b) => card(b, true)).join('')}</div>`;
    }
    $('bookings-groups').innerHTML = html;
  }

  function card(b, past = false) {
    const d = new Date(`${b.date}T12:00:00`);
    const deposit = b.payment_status === 'refunded'
      ? `${GR.money(b.deposit_cents)} deposit refunded`
      : b.payment_status === 'paid'
        ? `${GR.money(b.deposit_cents)} deposit paid`
        : `${GR.money(b.deposit_cents)} deposit due`;
    const balance = b.payment_status === 'paid' && b.price_cents > b.deposit_cents
      ? ` · ${GR.money(b.price_cents - b.deposit_cents)} balance on the day` : '';

    return `
      <article class="bk-card" ${past ? 'style="opacity:.72"' : ''}>
        <div class="bk-date" aria-hidden="true">
          <span class="m">${d.toLocaleDateString('en-US', { month: 'short' })}</span>
          <span class="d">${d.getDate()}</span>
          <span class="w">${d.toLocaleDateString('en-US', { weekday: 'short' })}</span>
        </div>
        <div class="bk-info">
          <h3>${GR.esc(b.service_name)} ${GR.statusPill(b.status)}</h3>
          <div class="bk-meta">
            <span>${PAW} ${GR.esc(b.dog.name)}${b.dog.breed ? ` · ${GR.esc(b.dog.breed)}` : ''}</span>
            <span>${CLOCK} ${GR.prettyTime(b.start_time)} – ${GR.prettyTime(b.end_time)}</span>
          </div>
          <div class="bk-sub">Ref ${GR.esc(b.code)} · ${deposit}${balance}</div>
        </div>
        <div class="bk-actions">
          <div class="bk-price">${GR.money(b.price_cents)}<small>${b.duration_min} min</small></div>
          ${b.can_cancel ? `<button class="link-danger" type="button" data-cancel-id="${b.id}">Cancel</button>` : ''}
        </div>
      </article>`;
  }

  function openCancel(id) {
    const booking = state.bookings.find((b) => b.id === id);
    if (!booking || !booking.can_cancel) return;
    state.cancelTarget = booking;
    $('cancel-error').textContent = '';
    $('cancel-details').innerHTML = `
      <strong style="color:var(--ink)">${GR.esc(booking.dog.name)} · ${GR.esc(booking.service_name)}</strong><br>
      ${GR.longDate(booking.date)} at ${GR.prettyTime(booking.start_time)}<br>
      Reference ${GR.esc(booking.code)}`;
    const note = $('refund-note');
    if (booking.refund_on_cancel) {
      note.style.background = 'var(--sage-wash)';
      note.style.color = 'var(--green-2)';
      note.textContent = `Your ${GR.money(booking.deposit_cents)} deposit will be refunded to your card.`;
    } else {
      note.style.background = 'var(--clay-wash)';
      note.style.color = '#82361f';
      note.textContent = `This is inside the 24-hour window, so the ${GR.money(booking.deposit_cents)} deposit is non-refundable.`;
    }
    GR.openModal('cancel-modal');
  }

  async function confirmCancel() {
    const booking = state.cancelTarget;
    if (!booking) return;
    const btn = $('cancel-confirm');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span>Cancelling';
    try {
      const res = await GR.api(`/api/bookings/${booking.id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ phone: state.phone }),
      });
      GR.closeModal('cancel-modal');
      GR.toast(res.refunded ? 'Cancelled — your deposit has been refunded.' : 'Cancelled. The deposit is non-refundable inside 24 hours.');
      await search(state.phone);
    } catch (err) {
      $('cancel-error').textContent = err.message;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Cancel appointment';
    }
  }
})();
