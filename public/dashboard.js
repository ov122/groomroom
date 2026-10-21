/* GroomRoom — owner dashboard */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const state = { sessionSignedIn: false, health: null,
    date: GR.isoToday(),
    tab: 'today',
    cfg: null,
    services: [],
    bookingsCache: [],
    agenda: null,
  };

  const TAB_TITLES = {
    today: 'Today',
    week: 'The week',
    bookings: 'All bookings',
    customers: 'Customers',
    texts: 'Texts',
  };

  init();

  function init() {
    $('login-form').addEventListener('submit', onLogin);
    const logoutBtn = $('logout');
    if (logoutBtn) logoutBtn.addEventListener('click', () => logout());

    document.querySelectorAll('.tab').forEach((tab) => {
      tab.addEventListener('click', () => switchTab(tab.dataset.tab));
    });

    $('day-prev').addEventListener('click', () => shiftDay(-1));
    $('day-next').addEventListener('click', () => shiftDay(1));
    $('day-today').addEventListener('click', () => { state.date = GR.isoToday(); refresh(); });

    $('add-btn').addEventListener('click', openAdd);
    $('texts-refresh').addEventListener('click', loadTexts);
    $('add-form').addEventListener('submit', submitAdd);
    $('ab-service').addEventListener('change', loadTimes);
    $('ab-date').addEventListener('change', loadTimes);
    $('b-search').addEventListener('input', GR.debounce(loadBookings, 280));
    $('b-status').addEventListener('change', loadBookings);

    $('agenda').addEventListener('click', (e) => {
      if (e.target.closest('[data-open-add]')) openAdd();
    });

    document.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action][data-id]');
      if (btn) handleStatus(Number(btn.dataset.id), btn.dataset.action);
    });

    setDateLabel();
    tryOwnerSession();
  }

  /** The signed-in owner goes straight in; everyone else sees the gate. */
  async function tryOwnerSession() {
    const me = await GR.me();
    if (me.signedIn) {
      if (me.role === 'owner') {
        await boot();
        return;
      }
      $('gate-who').textContent = `${me.user.email} is signed in, but isn't the salon owner.`;
    }
    if (GR.store.getItem('gr_owner_pin')) boot();
  }

  // ------------------------------------------------------------- auth
  async function onLogin(e) {
    e.preventDefault();
    const pin = $('pin').value.trim();
    const err = $('pin-error');
    err.textContent = '';
    if (!pin) return void (err.textContent = 'Enter your PIN.');
    const btn = $('unlock');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span>Unlocking';
    try {
      await GR.api('/api/owner/login', { method: 'POST', body: JSON.stringify({ pin }) });
      GR.store.setItem('gr_owner_pin', pin);
      $('pin').value = '';
      await boot();
    } catch (e2) {
      err.textContent = e2.message;
      $('pin').classList.add('invalid');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Unlock';
    }
  }

  async function boot() {
    try {
      if (!state.cfg) {
        state.cfg = await GR.api('/api/services');
        state.services = state.cfg.services;
        $('ab-service').innerHTML = state.services
          .map((s) => `<option value="${GR.esc(s.id)}">${GR.esc(s.name)} · ${s.duration} min · ${GR.money(s.price_cents)}</option>`)
          .join('');
      }
      $('gate').classList.add('hidden');
      $('app').classList.remove('hidden');
      state.sessionSignedIn = !GR.store.getItem('gr_owner_pin');
      showDataSource();
      const lo = $('logout');
      if (lo) lo.classList.remove('hidden');
      setDateLabel();
      await loadTab(state.tab);
    } catch (err) {
      if (err.status === 401) logout(true);
      else GR.toast(err.message, 'error');
    }
  }

  /** Tells Chis at a glance that this diary is the real one, and where it lives. */
  async function showDataSource() {
    const pill = $('data-pill');
    if (!pill || state.health) return;
    try {
      const health = await GR.api('/api/health');
      state.health = health;
      const live = health.data_source === 'supabase';
      pill.className = `data-pill ${live ? 'is-live' : 'is-local'}`;
      pill.textContent = live ? 'Supabase · live' : 'Local file only';
      pill.title = live
        ? `Saved to ${health.project}. Newest booking: ${health.newest_booking ? health.newest_booking.code : 'none yet'}`
        : 'Bookings are only saved on this machine. Set SUPABASE_URL and SUPABASE_SERVICE_KEY in .env.';
    } catch (_) {
      pill.textContent = '';
    }
  }

  function logout(silent) {
    GR.store.removeItem('gr_owner_pin');
    if (state.sessionSignedIn) {
      GR.api('/api/auth/logout', { method: 'POST' }).catch(() => {});
      state.sessionSignedIn = false;
      location.href = '/login.html?next=/dashboard.html';
      return;
    }
    $('gate').classList.remove('hidden');
    $('app').classList.add('hidden');
    const lo = $('logout');
    if (lo) lo.classList.add('hidden');
    if (!silent) GR.toast('Logged out.');
  }

  async function owner(url, options) {
    try {
      return await GR.ownerApi(url, options);
    } catch (err) {
      if (err.status === 401) logout(true);
      throw err;
    }
  }

  // ------------------------------------------------------------- nav
  function switchTab(tab) {
    state.tab = tab;
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === tab));
    document.querySelectorAll('.owner-panel').forEach((p) => p.classList.toggle('hidden', p.dataset.panel !== tab));
    $('page-title').textContent = TAB_TITLES[tab] || 'Dashboard';
    loadTab(tab);
  }

  function shiftDay(delta) {
    const d = new Date(`${state.date}T12:00:00`);
    d.setDate(d.getDate() + delta);
    state.date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    refresh();
  }

  function setDateLabel() {
    $('date-label').textContent = state.date === GR.isoToday() ? `Today · ${GR.prettyDate(state.date)}` : GR.prettyDate(state.date);
  }

  function refresh() {
    setDateLabel();
    loadTab(state.tab);
  }

  function loadTab(tab) {
    if (tab === 'today') return loadAgenda();
    if (tab === 'week') return loadWeek();
    if (tab === 'bookings') return loadBookings();
    if (tab === 'customers') return loadCustomers();
    if (tab === 'texts') return loadTexts();
    return Promise.resolve();
  }

  // ------------------------------------------------------------- today
  async function loadAgenda() {
    try {
      const data = await owner(`/api/owner/agenda?date=${state.date}`);
      state.agenda = data;
      renderStats(data.stats);
      renderAgenda(data.bookings);
    } catch (err) {
      if (err.status !== 401) GR.toast(err.message, 'error');
    }
  }

  function renderStats(s) {
    $('stats').innerHTML = `
      <div class="stat"><div class="k">Appointments</div><div class="v">${s.appointments}</div><div class="s">confirmed &amp; completed</div></div>
      <div class="stat"><div class="k">Expected takings</div><div class="v">${GR.money(s.revenue_cents)}</div><div class="s">gross for the day</div></div>
      <div class="stat"><div class="k">Deposits taken</div><div class="v">${GR.money(s.deposit_cents)}</div><div class="s">${s.outstanding ? `${s.outstanding} outstanding` : 'all collected'}</div></div>
      <div class="stat"><div class="k">Completed</div><div class="v">${s.completed}</div><div class="s">${s.no_shows} no-show${s.no_shows === 1 ? '' : 's'}</div></div>`;
  }

  function renderAgenda(bookings) {
    const el = $('agenda');
    if (!bookings.length) {
      el.className = 'agenda-empty';
      el.innerHTML = `
        <strong>Nothing in the diary</strong>
        A quiet day at the salon.
        <div style="margin-top:14px"><button class="mini-btn" data-open-add type="button">Add a booking</button></div>`;
      return;
    }
    el.className = 'agenda';
    el.innerHTML = bookings.map((b) => {
      const actions = b.status === 'confirmed'
        ? `<button class="mini-btn" data-action="completed" data-id="${b.id}" type="button">Done</button>
           <button class="mini-btn" data-action="no_show" data-id="${b.id}" type="button">No-show</button>
           <button class="mini-btn danger" data-action="cancelled" data-id="${b.id}" type="button">Cancel</button>`
        : b.status === 'pending'
          ? '<span class="tiny muted">Awaiting payment</span>'
          : GR.statusPill(b.status);
      return `
        <div class="agenda-row status-${GR.esc(b.status)}">
          <div class="agenda-time">${GR.prettyTime(b.start_time)}<small>${b.duration_min} min</small></div>
          <div class="agenda-main">
            <h4>${GR.esc(b.dog.name)}
              <span class="tag">${GR.esc(b.service_name)}</span>
              ${b.source === 'manual' ? '<span class="tag">Phone-in</span>' : ''}
              ${b.payment_status === 'unpaid' ? '<span class="tag" style="color:var(--gold);border-color:#e3d3b8">Deposit due</span>' : ''}
            </h4>
            <div class="who">
              <span>${GR.esc(b.customer.name)}</span><span>${GR.esc(b.customer.phone)}</span><span>${GR.esc(b.code)}</span>
            </div>
            ${b.dog.notes ? `<div class="notes">${GR.esc(b.dog.notes)}</div>` : ''}
          </div>
          <div class="agenda-actions">${actions}</div>
        </div>`;
    }).join('');
  }

  // ------------------------------------------------------------- week
  async function loadWeek() {
    try {
      const data = await owner(`/api/owner/week?date=${state.date}`);
      $('week-label').textContent = `${GR.prettyDate(data.start)} — ${GR.prettyDate(data.days[6].date)}`;
      $('week-grid').innerHTML = data.days.map((day) => {
        const d = new Date(`${day.date}T12:00:00`);
        const items = day.bookings.length
          ? day.bookings.map((b) => `
              <div class="week-item ${b.status === 'completed' ? 'done' : ''} ${b.status === 'cancelled' ? 'cancel' : ''} ${b.status === 'no_show' ? 'no_show' : ''}">
                <strong>${GR.prettyTime(b.start_time).replace(':00', '')} · ${GR.esc(b.dog.name)}</strong>${GR.esc(b.service_name)}
              </div>`).join('')
          : `<div class="week-empty">${day.closed ? 'Closed' : 'Free'}</div>`;
        return `
          <div class="week-col ${day.date === GR.isoToday() ? 'is-today' : ''}">
            <button class="week-head" type="button" data-week-date="${day.date}">
              <span class="wd">${d.toLocaleDateString('en-US', { weekday: 'short' })}</span>
              <span class="dn">${d.getDate()}</span>
              <span class="sum">${day.closed ? 'Closed' : `${day.count} groom${day.count === 1 ? '' : 's'} · ${GR.money(day.revenue_cents)}`}</span>
            </button>
            <div class="week-items">${items}</div>
          </div>`;
      }).join('');

      $('week-grid').querySelectorAll('[data-week-date]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.date = btn.dataset.weekDate;
          setDateLabel();
          switchTab('today');
        });
      });
    } catch (err) {
      if (err.status !== 401) GR.toast(err.message, 'error');
    }
  }

  // ------------------------------------------------------------- bookings
  async function loadBookings() {
    const params = new URLSearchParams();
    const q = $('b-search').value.trim();
    const status = $('b-status').value;
    if (q) params.set('q', q);
    if (status) params.set('status', status);
    try {
      const data = await owner(`/api/owner/bookings?${params}`);
      state.bookingsCache = data.bookings;
      renderBookings(data.bookings);
    } catch (err) {
      if (err.status !== 401) GR.toast(err.message, 'error');
    }
  }

  function renderBookings(bookings) {
    $('b-empty').classList.toggle('hidden', bookings.length > 0);
    $('b-rows').innerHTML = bookings.map((b) => {
      const actions = b.status === 'confirmed'
        ? `<button class="mini-btn" data-action="completed" data-id="${b.id}" type="button">Done</button>
           <button class="mini-btn" data-action="no_show" data-id="${b.id}" type="button">No-show</button>
           <button class="mini-btn danger" data-action="cancelled" data-id="${b.id}" type="button">Cancel</button>`
        : '';
      return `
        <tr>
          <td><span class="main">${GR.prettyDate(b.date)}</span><span class="sub">${GR.prettyTime(b.start_time)} – ${GR.prettyTime(b.end_time)}</span></td>
          <td><span class="main">${GR.esc(b.dog.name)}</span><span class="sub">${GR.esc(b.dog.breed || '—')}</span></td>
          <td><span class="main">${GR.esc(b.customer.name)}</span><span class="sub">${GR.esc(b.customer.phone)}</span></td>
          <td><span class="main">${GR.esc(b.service_name)}</span><span class="sub">${GR.money(b.price_cents)} · ${b.duration_min} min</span></td>
          <td>${GR.statusPill(b.status)}</td>
          <td>${GR.statusPill(b.payment_status)}<span class="sub">${GR.money(b.deposit_cents)}</span></td>
          <td class="right">${actions}</td>
        </tr>`;
    }).join('');
  }

  // ------------------------------------------------------------- customers
  async function loadCustomers() {
    try {
      const data = await owner('/api/owner/customers');
      const dogs = data.customers.reduce((n, c) => n + c.dogs.length, 0);
      $('cust-count').textContent = `${data.customers.length} customers · ${dogs} dogs`;
      $('cust-grid').innerHTML = data.customers.map((c) => `
        <article class="cust">
          <h3>${GR.esc(c.name)}</h3>
          <p class="contact">${GR.esc(c.phone)}${c.email ? ' · ' + GR.esc(c.email) : ''}</p>
          <div class="dogs">${c.dogs.length
            ? c.dogs.map((d) => `<span class="dog"><svg viewBox="0 0 24 24" fill="currentColor"><ellipse cx="12" cy="16.4" rx="4.4" ry="3.8"/><circle cx="6.3" cy="11.4" r="2.3"/><circle cx="10.1" cy="7.7" r="2.3"/><circle cx="14.9" cy="7.7" r="2.3"/><circle cx="18.7" cy="11.4" r="2.3"/></svg>${GR.esc(d.name)}<small>${GR.esc([d.breed, d.size].filter(Boolean).join(' · '))}</small></span>`).join('')
            : '<span class="tiny muted">No dogs on file</span>'}</div>
          <div class="cust-stats">
            <span><b>${c.booking_count}</b>bookings</span>
            <span><b>${GR.money(c.spent_cents)}</b>lifetime</span>
            <span><b>${c.last_visit ? GR.prettyDate(c.last_visit, { weekday: false }) : '—'}</b>last visit</span>
          </div>
        </article>`).join('');
    } catch (err) {
      if (err.status !== 401) GR.toast(err.message, 'error');
    }
  }

  // ------------------------------------------------------------- texts
  async function loadTexts() {
    try {
      const data = await owner('/api/owner/messages');
      const el = $('msg-list');
      if (!data.messages.length) {
        el.innerHTML = '<div style="padding:36px; text-align:center; color:var(--muted); font-size:13px">No texts yet — confirmations and reminders will appear here.</div>';
        return;
      }
      el.innerHTML = data.messages.map((m) => {
        const when = new Date(m.created_at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
        return `
          <div class="msg">
            <div class="msg-meta">
              <span class="kind ${GR.esc(m.kind)}">${GR.esc(m.kind)}</span>
              <span>${GR.esc(m.phone)}</span>
              ${m.dog_name ? `<span>${GR.esc(m.dog_name)}${m.code ? ' · ' + GR.esc(m.code) : ''}</span>` : ''}
            </div>
            <div class="msg-time">${when}</div>
            <p class="msg-body">${GR.esc(m.body)}</p>
          </div>`;
      }).join('');
    } catch (err) {
      if (err.status !== 401) GR.toast(err.message, 'error');
    }
  }

  // ------------------------------------------------------------- actions
  function findBooking(id) {
    return (state.agenda ? state.agenda.bookings.find((b) => b.id === id) : null)
      || state.bookingsCache.find((b) => b.id === id) || null;
  }

  async function handleStatus(id, status) {
    const b = findBooking(id);
    const label = b ? `${b.dog.name}, ${GR.prettyDate(b.date)} at ${GR.prettyTime(b.start_time)}` : 'this appointment';

    if (status === 'no_show') {
      const ok = await ask(`${label} didn't arrive?`, 'The deposit stays with the salon and the time is released.', 'Mark no-show', true);
      if (!ok) return;
    }
    if (status === 'cancelled') {
      const ok = await ask('Cancel this appointment?', `${label} will be cancelled and the customer gets a text. Deposits are refunded only outside the 24-hour window.`, 'Cancel appointment', true);
      if (!ok) return;
    }

    try {
      await owner(`/api/owner/bookings/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
      GR.toast({ completed: 'Marked as done.', no_show: 'Marked as a no-show.', cancelled: 'Cancelled — customer texted.', confirmed: 'Confirmed.' }[status] || 'Updated.');
      refresh();
    } catch (err) {
      if (err.status !== 401) GR.toast(err.message, 'error');
    }
  }

  // ------------------------------------------------------------- add booking
  function openAdd() {
    $('add-form').reset();
    $('ab-error').textContent = '';
    $('ab-date').min = GR.isoToday();
    $('ab-date').value = state.date >= GR.isoToday() ? state.date : GR.isoToday();
    if (!$('ab-service').options.length && state.services.length) {
      $('ab-service').innerHTML = state.services
        .map((s) => `<option value="${GR.esc(s.id)}">${GR.esc(s.name)} · ${s.duration} min · ${GR.money(s.price_cents)}</option>`)
        .join('');
    }
    GR.openModal('add-modal');
    loadTimes();
  }

  async function loadTimes() {
    const serviceId = $('ab-service').value;
    const date = $('ab-date').value;
    const select = $('ab-time');
    const note = $('ab-time-note');
    if (!serviceId || !date) return;
    select.innerHTML = '<option value="">Loading…</option>';
    note.textContent = '';
    try {
      const data = await GR.api(`/api/availability?service_id=${encodeURIComponent(serviceId)}&date=${encodeURIComponent(date)}`);
      if (!data.open) { select.innerHTML = '<option value="">Closed</option>'; note.textContent = '· closed'; return; }
      if (!data.slots.length) { select.innerHTML = '<option value="">No free times</option>'; note.textContent = '· fully booked'; return; }
      select.innerHTML = data.slots.map((s) => `<option value="${s.start}">${GR.prettyTime(s.start)} – ${GR.prettyTime(s.end)}</option>`).join('');
      note.textContent = `· ${data.slots.length} free`;
    } catch (_) {
      select.innerHTML = '<option value="">Couldn\'t load</option>';
    }
  }

  async function submitAdd(e) {
    e.preventDefault();
    const errEl = $('ab-error');
    errEl.textContent = '';
    const name = $('ab-name').value.trim();
    const phone = $('ab-phone').value.trim();
    const dogName = $('ab-dog').value.trim();
    const start = $('ab-time').value;

    const problems = [];
    if (name.length < 2) problems.push(['ab-name', "Enter the customer's name."]);
    if (GR.phoneDigits(phone).length < 7) problems.push(['ab-phone', 'Enter a valid mobile number.']);
    if (!dogName) problems.push(['ab-dog', "Enter the dog's name."]);
    if (!start) problems.push(['ab-time', 'Pick a free time.']);
    ['ab-name', 'ab-phone', 'ab-dog', 'ab-time'].forEach((id) => $(id).classList.remove('invalid'));
    if (problems.length) {
      problems.forEach(([id]) => $(id).classList.add('invalid'));
      errEl.textContent = problems[0][1];
      $(problems[0][0]).focus();
      return;
    }

    const btn = $('ab-submit');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span>Adding';
    try {
      const res = await owner('/api/owner/bookings', {
        method: 'POST',
        body: JSON.stringify({
          service_id: $('ab-service').value,
          date: $('ab-date').value,
          start,
          name,
          phone,
          email: '',
          dog_name: dogName,
          breed: $('ab-breed').value.trim(),
          size: $('ab-size').value,
          dog_notes: $('ab-notes').value.trim(),
        }),
      });
      GR.closeModal('add-modal');
      GR.toast(`${res.booking.dog.name} added to the diary.`);
      state.date = res.booking.date;
      setDateLabel();
      switchTab('today');
    } catch (err) {
      errEl.textContent = err.message;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Add booking';
    }
  }

  // ------------------------------------------------------------- confirm
  function ask(title, body, confirmLabel, danger) {
    return new Promise((resolve) => {
      const wrap = document.createElement('div');
      wrap.className = 'modal-backdrop';
      wrap.innerHTML = `
        <div class="modal" style="max-width:430px" role="dialog" aria-modal="true">
          <div class="modal-head">
            <div><h2>${GR.esc(title)}</h2><p style="margin-top:8px; font-size:13.5px; color:var(--ink-2); line-height:1.55">${GR.esc(body)}</p></div>
            <button class="modal-close" data-close-modal type="button" aria-label="Close">✕</button>
          </div>
          <div class="modal-body">
            <div class="modal-foot">
              <button class="btn btn-secondary" data-close-modal type="button">Never mind</button>
              <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-confirm type="button">${GR.esc(confirmLabel)}</button>
            </div>
          </div>
        </div>`;
      document.body.appendChild(wrap);
      const finish = (v) => { GR.closeModal(wrap); wrap.remove(); resolve(v); };
      wrap.querySelector('[data-confirm]').addEventListener('click', () => finish(true));
      wrap.querySelectorAll('[data-close-modal]').forEach((b) => b.addEventListener('click', () => finish(false)));
      wrap.addEventListener('click', (e) => { if (e.target === wrap) finish(false); });
      GR.openModal(wrap);
    });
  }
})();
