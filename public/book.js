/* GroomRoom — customer booking flow */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const state = {
    stripe: false,
    stripeKey: null,
    embedded: false,
    sessionId: null,
    stripeJs: null,
    config: null,
    services: [],
    serviceId: null,
    date: null,
    slot: null,
    step: 1,
    details: null,
    hold: null,
    holdEndsAt: 0,
    timer: null,
    requestSeq: 0,
  };

  const CHECK = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8.4l3.1 3L13 4.8"/></svg>';

  init();

  async function init() {
    renderDateStrip();
    try {
      const cfg = await GR.api('/api/services');
      state.config = cfg;
      state.services = cfg.services;
      state.serviceId = cfg.services[0] ? cfg.services[0].id : null;
      state.date = GR.isoToday();

      document.querySelectorAll('[data-deposit]').forEach((el) => {
        el.textContent = GR.money(cfg.deposit_cents);
      });
      $('pay-amount').textContent = GR.money(cfg.deposit_cents);
      if (cfg.payments === 'stripe') {
        state.stripe = true;
        state.stripeKey = cfg.stripe_key || null;
        const mock = $('mock-fields');
        const note = $('stripe-note');
        if (mock) mock.hidden = true;
        if (note) note.hidden = false;
        const btn = $('pay-btn');
        if (btn) btn.textContent = `Pay ${GR.money(cfg.deposit_cents)} deposit`;
        if (isFramed()) showFrameWarning();
      }

      renderServices();
      renderDateStrip();
      bindEvents();
      renderSummary();
      prefillAccount();
      await loadSlots();
    } catch (err) {
      $('slot-area').innerHTML = `<div class="time-empty"><strong>The salon's calendar can't be reached</strong>${GR.esc(err.message)}</div>`;
    }
  }

  /** Signed-in customers shouldn't retype their own details. */
  async function prefillAccount() {
    const session = await GR.me();
    if (!session.signedIn) return;
    const nameField = $('cust-name');
    const emailField = $('cust-email');
    const phoneField = $('cust-phone');
    const c = session.customer;
    if (c) {
      if (!nameField.value) nameField.value = c.name || '';
      if (!phoneField.value && c.phone) phoneField.value = c.phone;
      if (!emailField.value && c.email) emailField.value = c.email;
    }
    if (!emailField.value) emailField.value = session.user.email;
  }

  function currentService() {
    return state.services.find((s) => s.id === state.serviceId) || null;
  }

  function bindEvents() {
    $('service-list').addEventListener('click', (e) => {
      const row = e.target.closest('[data-service]');
      if (row) setService(row.dataset.service);
    });

    $('date-strip').addEventListener('click', (e) => {
      const chip = e.target.closest('[data-date]');
      if (chip) setDate(chip.dataset.date);
    });

    $('slot-area').addEventListener('click', (e) => {
      const chip = e.target.closest('[data-slot]');
      if (chip) return selectSlot(chip.dataset.slot);
      const jump = e.target.closest('[data-suggest-date]');
      if (jump) setDate(jump.dataset.suggestDate);
    });

    $('to-details').addEventListener('click', () => {
      if (state.slot) showStep(2);
    });

    document.querySelectorAll('[data-back]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (state.step === 3) stopTimer();
        showStep(Number(btn.dataset.back));
      });
    });

    $('size-seg').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-size]');
      if (!btn) return;
      $('size-seg').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === btn));
    });

    $('details-form').addEventListener('submit', onDetailsSubmit);
    $('pay-form').addEventListener('submit', onPaySubmit);

    const cardInput = $('card-number');
    cardInput.addEventListener('input', () => {
      cardInput.value = GR.formatCard(cardInput.value);
      cardInput.classList.remove('invalid');
      const digits = cardInput.value.replace(/\D/g, '');
      $('card-brand').textContent = digits.startsWith('4') ? 'VISA' : digits.length ? 'CARD' : '';
    });
    $('card-expiry').addEventListener('input', (e) => {
      e.target.value = GR.formatExpiry(e.target.value);
      e.target.classList.remove('invalid');
    });
    $('card-cvc').addEventListener('input', (e) => {
      e.target.value = e.target.value.replace(/\D/g, '').slice(0, 4);
      e.target.classList.remove('invalid');
    });

    $('confirm-area').addEventListener('click', (e) => {
      if (!e.target.closest('#book-another')) return;
      state.hold = null;
      state.slot = null;
      state.date = GR.isoToday();
      renderDateStrip();
      renderSummary();
      showStep(1, false);
      loadSlots();
      document.getElementById('book').scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

  // ------------------------------------------------------------- step 1
  function renderServices() {
    $('service-list').innerHTML = state.services
      .map((s) => `
        <button type="button" class="svc-row ${s.id === state.serviceId ? 'is-selected' : ''}"
                data-service="${GR.esc(s.id)}" role="radio" aria-checked="${s.id === state.serviceId}">
          <span class="svc-radio" aria-hidden="true"></span>
          <span>
            <span class="svc-name">${GR.esc(s.name)}</span>
            <span class="svc-desc">${GR.esc(s.blurb)}</span>
          </span>
          <span class="svc-dur">${s.duration} min</span>
          <span class="svc-price">${GR.money(s.price_cents)}</span>
        </button>`)
      .join('');
    const svc = currentService();
    if (svc) $('svc-hint').textContent = `${svc.name} · ${svc.duration} min`;
  }

  function renderDateStrip() {
    const strip = $('date-strip');
    if (!strip) return;
    const today = GR.isoToday();
    let html = '';
    for (let i = 0; i < 14; i++) {
      const date = GR.isoToday(i);
      const d = new Date(`${date}T12:00:00`);
      html += `
        <button type="button" class="day ${date === state.date ? 'is-selected' : ''}" data-date="${date}"
                aria-pressed="${date === state.date}" aria-label="${GR.longDate(date)}">
          <span class="dow">${d.toLocaleDateString('en-US', { weekday: 'short' })}</span>
          <span class="num">${d.getDate()}</span>
          <span class="mon">${i === 0 ? 'Today' : d.toLocaleDateString('en-US', { month: 'short' })}</span>
        </button>`;
    }
    strip.innerHTML = html;
  }

  function setService(id) {
    if (id === state.serviceId) return;
    state.serviceId = id;
    state.slot = null;
    renderServices();
    renderSummary();
    loadSlots();
  }

  function setDate(date) {
    if (date === state.date) return;
    state.date = date;
    state.slot = null;
    renderDateStrip();
    renderSummary();
    loadSlots();
  }

  async function loadSlots() {
    const svc = currentService();
    if (!svc) return;
    const seq = ++state.requestSeq;
    const area = $('slot-area');
    $('slot-date-label').textContent = GR.longDate(state.date);
    area.innerHTML = '<div class="times-loading"><span class="spinner"></span>Checking the diary…</div>';

    try {
      const data = await GR.api(`/api/availability?service_id=${encodeURIComponent(svc.id)}&date=${encodeURIComponent(state.date)}`);
      if (seq !== state.requestSeq) return;
      renderSlots(data, svc, seq);
    } catch (err) {
      if (seq !== state.requestSeq) return;
      area.innerHTML = `<div class="time-empty"><strong>Couldn't load times</strong>${GR.esc(err.message)}</div>`;
    }
  }

  function renderSlots(data, svc, seq) {
    const area = $('slot-area');

    if (!data.open) {
      area.innerHTML = `<div class="time-empty"><strong>Closed on ${GR.prettyDate(state.date)}</strong>GroomRoom isn't taking bookings that day.</div>`;
      return;
    }

    if (!data.slots.length) {
      area.innerHTML = `
        <div class="time-empty">
          <strong>Fully booked on ${GR.prettyDate(state.date)}</strong>
          No ${GR.esc(svc.name.toLowerCase())} slots left that day. Next availability:
          <div class="time-suggest" id="suggest-row"><span class="tiny muted">Looking ahead…</span></div>
        </div>`;
      fillSuggestions(svc, seq);
      return;
    }

    const morning = data.slots.filter((s) => Number(s.start.slice(0, 2)) < 12);
    const afternoon = data.slots.filter((s) => Number(s.start.slice(0, 2)) >= 12);
    const group = (title, list) => (list.length
      ? `<div class="time-group"><h4>${title}</h4><div class="times">${list.map(chip).join('')}</div></div>`
      : '');

    area.innerHTML = `<div class="time-groups">${group('Morning', morning)}${group('Afternoon', afternoon)}</div>`;

    function chip(s) {
      const on = state.slot && state.slot.start === s.start;
      return `<button type="button" class="time-chip ${on ? 'is-selected' : ''}" data-slot="${s.start}"
                aria-pressed="${Boolean(on)}" aria-label="${GR.prettyTime(s.start)}">${GR.prettyTime(s.start).replace(':00', '')}</button>`;
    }
  }

  async function fillSuggestions(svc, seq) {
    const found = [];
    for (let i = 1; i <= 14 && found.length < 3; i++) {
      try {
        const res = await GR.api(`/api/availability?service_id=${encodeURIComponent(svc.id)}&date=${GR.isoToday(i)}`);
        if (res.open && res.slots.length) found.push({ date: GR.isoToday(i), first: res.slots[0].start });
      } catch (_) { /* keep looking */ }
    }
    if (seq !== state.requestSeq) return;
    const row = $('suggest-row');
    if (!row) return;
    row.innerHTML = found.length
      ? found.map((f) => `<button type="button" data-suggest-date="${f.date}">${GR.prettyDate(f.date)} · ${GR.prettyTime(f.first)}</button>`).join('')
      : '<span class="tiny muted">Nothing in the next two weeks — call 555-0100.</span>';
  }

  function selectSlot(start) {
    const svc = currentService();
    if (!svc) return;
    const [h, m] = start.split(':').map(Number);
    const endMin = h * 60 + m + svc.duration;
    const end = `${String(Math.floor(endMin / 60)).padStart(2, '0')}:${String(endMin % 60).padStart(2, '0')}`;
    state.slot = { start, end };
    document.querySelectorAll('#slot-area [data-slot]').forEach((el) => {
      const on = el.dataset.slot === start;
      el.classList.toggle('is-selected', on);
      el.setAttribute('aria-pressed', on);
    });
    renderSummary();
  }

  function renderSummary() {
    const svc = currentService();
    const summary = $('summary');
    const total = $('summary-total');
    const btn = $('to-details');
    if (!summary) return;

    if (!svc) {
      summary.innerHTML = '<div class="summary-line"><span class="muted">Choose a service and a time.</span></div>';
      total.innerHTML = '';
      btn.disabled = true;
      return;
    }

    if (!state.slot) {
      summary.innerHTML = `<div class="summary-line"><strong>${GR.esc(svc.name)}</strong><span class="sep">·</span>${svc.duration} min</div>
        <div class="summary-sub">${GR.esc(svc.blurb)}</div>`;
      total.innerHTML = `<span class="amt">${GR.money(svc.price_cents)}</span><span class="cap">${GR.money(state.config.deposit_cents)} deposit today</span>`;
      btn.disabled = true;
      return;
    }

    summary.innerHTML = `<div class="summary-line">
        <strong>${GR.esc(svc.name)}</strong>
        <span class="sep">·</span>${GR.longDate(state.date)}
        <span class="sep">·</span>${GR.prettyTime(state.slot.start)} – ${GR.prettyTime(state.slot.end)}
      </div>
      <div class="summary-sub">${GR.money(svc.price_cents)} total · ${GR.money(state.config.deposit_cents)} deposit today</div>`;
    total.innerHTML = `<span class="amt">${GR.money(svc.price_cents)}</span><span class="cap">${svc.duration} min</span>`;
    btn.disabled = false;
  }

  // ------------------------------------------------------------- step 2
  function onDetailsSubmit(e) {
    e.preventDefault();
    const name = $('cust-name').value.trim();
    const phone = $('cust-phone').value.trim();
    const email = $('cust-email').value.trim();
    const dogName = $('dog-name').value.trim();
    const breed = $('dog-breed').value.trim();
    const notes = $('dog-notes').value.trim();
    const sizeBtn = $('size-seg').querySelector('button.on');
    const size = sizeBtn ? sizeBtn.dataset.size : 'Medium';

    const errEl = $('details-error');
    errEl.textContent = '';
    const problems = [];
    if (name.length < 2) problems.push(['cust-name', 'Please tell us your name.']);
    if (GR.phoneDigits(phone).length < 7) problems.push(['cust-phone', "That mobile number looks incomplete."]);
    if (email && !/^\S+@\S+\.\S+$/.test(email)) problems.push(['cust-email', 'That email address looks off.']);
    if (!dogName) problems.push(['dog-name', "Please add your dog's name."]);

    ['cust-name', 'cust-phone', 'cust-email', 'dog-name'].forEach((id) => $(id).classList.remove('invalid'));
    if (problems.length) {
      problems.forEach(([id]) => $(id).classList.add('invalid'));
      errEl.textContent = problems[0][1];
      $(problems[0][0]).focus();
      return;
    }

    state.details = {
      customer: { name, phone, email },
      dog: { name: dogName, breed, size, notes },
    };

    showStep(3);
    startHold();
  }

  // ------------------------------------------------------------- step 3
  function renderOrder() {
    const svc = currentService();
    const dog = state.details ? state.details.dog.name : 'your dog';
    const deposit = Math.min(state.config.deposit_cents, svc.price_cents);
    const balance = Math.max(0, svc.price_cents - deposit);
    $('reminder-time').textContent = GR.prettyTime(state.slot.start);
    $('pay-amount').textContent = GR.money(deposit);
    $('order-card').innerHTML = `
      <div class="order-head">
        <h3>${GR.esc(svc.name)}</h3>
        <span>${GR.esc(dog)}</span>
      </div>
      <div class="order-body">
        <div class="order-row"><span>Date</span><strong>${GR.longDate(state.date)}</strong></div>
        <div class="order-row"><span>Time</span><strong>${GR.prettyTime(state.slot.start)} – ${GR.prettyTime(state.slot.end)}</strong></div>
        <div class="order-row"><span>Groom</span><strong>${GR.money(svc.price_cents)}</strong></div>
        <div class="order-row"><span>Deposit today</span><strong>−${GR.money(deposit)}</strong></div>
        <div class="order-row"><span>${balance > 0 ? 'Balance at the salon' : 'Paid in full today'}</span><strong>${GR.money(balance)}</strong></div>
        <div class="order-row due"><span>Due now</span><strong>${GR.money(deposit)}</strong></div>
      </div>
      <div class="order-note">Refundable if you cancel at least ${state.config.cancel_hours} hours ahead.</div>`;
  }

  async function startHold() {
    renderOrder();
    setPayEnabled(false);
    setHold('Holding your slot…', false);
    $('pay-error').classList.add('hidden');

    try {
      const res = await GR.api('/api/bookings/hold', {
        method: 'POST',
        body: JSON.stringify({
          service_id: state.serviceId,
          date: state.date,
          start: state.slot.start,
          customer: state.details.customer,
          dog: state.details.dog,
          notes: state.details.dog.notes,
        }),
      });
      state.hold = res.booking;
      state.holdEndsAt = res.hold_expires_at ? new Date(res.hold_expires_at).getTime() : Date.now() + (res.hold_minutes || 10) * 60000;
      startTimer();
      setPayEnabled(true);
      mountEmbeddedCheckout();
    } catch (err) {
      stopTimer();
      GR.toast(err.message, 'error');
      if (err.status === 409) {
        showStep(1);
        state.slot = null;
        renderSummary();
        loadSlots();
      } else {
        showStep(2);
      }
    }
  }

  function startTimer() {
    stopTimer();
    tick();
    state.timer = setInterval(tick, 1000);
  }
  function stopTimer() {
    if (state.timer) clearInterval(state.timer);
    state.timer = null;
  }

  function tick() {
    const left = state.holdEndsAt - Date.now();
    if (left <= 0) {
      stopTimer();
      setHold('Hold expired', true);
      setPayEnabled(false);
      const err = $('pay-error');
      err.classList.remove('hidden');
      err.innerHTML = 'Your ten-minute hold expired and the slot went back to the diary. <button type="button" class="btn-quiet" data-restart>Pick a time again</button>';
      wireRestart(err);
      return;
    }
    const total = Math.ceil(left / 1000);
    setHold(`Slot held · ${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`, total < 120);
  }

  function setHold(text, low) {
    $('hold-text').textContent = text;
    $('hold-pill').classList.toggle('low', Boolean(low));
  }

  function setPayEnabled(on) {
    const btn = $('pay-btn');
    btn.disabled = !on;
    if (on) btn.textContent = `Pay ${GR.money(Math.min(state.config.deposit_cents, currentService().price_cents))} deposit`;
  }

  function wireRestart(container) {
    const btn = container.querySelector('[data-restart]');
    if (!btn) return;
    btn.addEventListener('click', () => {
      showStep(1);
      state.slot = null;
      renderSummary();
      loadSlots();
    });
  }

  // ------------------------------------------------------ stripe embedded

  function loadStripeJs() {
    if (window.Stripe) return Promise.resolve(window.Stripe);
    if (!state.stripeJs) {
      state.stripeJs = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = 'https://js.stripe.com/v3/';
        script.async = true;
        script.onload = () => (window.Stripe ? resolve(window.Stripe) : reject(new Error('Stripe.js did not load')));
        script.onerror = () => reject(new Error('Stripe.js could not be reached'));
        document.head.appendChild(script);
      });
    }
    return state.stripeJs;
  }

  /**
   * Embedded Checkout keeps the customer on this page — no redirect, so it
   * works inside the preview panel's iframe, where hosted Checkout is refused.
   * Any failure falls back to the hosted button rather than dead-ending.
   */
  async function mountEmbeddedCheckout() {
    if (!state.stripe || !state.stripeKey || !state.hold || state.embedded) return;

    const wrap = $('embedded-wrap');
    const mount = $('embedded-checkout');
    const loading = $('embedded-loading');
    if (!wrap || !mount) return;

    wrap.hidden = false;
    if (loading) loading.hidden = false;

    try {
      const [Stripe] = await Promise.all([loadStripeJs()]);
      const res = await GR.api(`/api/bookings/${state.hold.id}/checkout`, {
        method: 'POST',
        body: JSON.stringify({ embedded: true }),
      });
      if (!res.client_secret) throw new Error('No client secret');

      state.sessionId = res.session_id;
      const stripe = Stripe(state.stripeKey);
      const checkout = await stripe.initEmbeddedCheckout({ clientSecret: res.client_secret });
      checkout.mount('#embedded-checkout');
      state.embedded = true;

      if (loading) loading.hidden = true;
      const btn = $('pay-btn');
      const note = $('stripe-note');
      const warn = $('frame-warning');
      if (btn) btn.hidden = true;
      if (note) note.hidden = true;
      // Embedded payment works inside a frame, so the "open a new tab" notice
      // is only correct when this fallback path is actually in use.
      if (warn) warn.hidden = true;

      // Payment succeeded → Stripe redirects to our return URL, which verifies
      // the session server-side before anything is marked paid.
    } catch (err) {
      state.embedded = false;
      wrap.hidden = true;
      if (isFramed()) showFrameWarning();
    }
  }

  function isFramed() {
    try {
      return window.self !== window.top;
    } catch (e) {
      return true;
    }
  }

  // Stripe refuses to render a Checkout page inside an iframe ("not able to run
  // in an iFrame"), which is exactly how the workspace preview displays this
  // app. Say so up front rather than leaving the customer on a spinner.
  function showFrameWarning() {
    const box = $('frame-warning');
    const url = $('frame-url');
    if (url) url.textContent = location.origin + '/';
    if (box) box.hidden = false;
  }

  async function startStripeCheckout() {
    const errEl = $('pay-error');
    const btn = $('pay-btn');
    errEl.classList.add('hidden');
    btn.disabled = true;
    const label = btn.textContent;
    btn.innerHTML = '<span class="spinner"></span>Opening Stripe…';

    try {
      const res = await GR.api(`/api/bookings/${state.hold.id}/checkout`, { method: 'POST' });

      if (isFramed()) {
        // A new tab escapes the frame; if the sandbox blocks popups, keep the
        // URL on screen so it can be copied instead of silently failing.
        showFrameWarning();
        const opened = window.open(res.url, '_blank');
        const urlEl = $('frame-url');
        if (urlEl) urlEl.textContent = res.url;
        if (!opened) {
          btn.disabled = false;
          btn.textContent = label;
          const warn = $('frame-warning');
          if (warn) warn.classList.add('frame-warning--blocked');
          return;
        }
        return;
      }

      // Full navigation: Stripe hosts the card form, so card data never
      // passes through this page.
      window.location.assign(res.url);
    } catch (err) {
      btn.disabled = false;
      btn.textContent = label;
      if (err.status === 409) {
        stopTimer();
        setHold('Hold expired', true);
        errEl.innerHTML = `${GR.esc(err.message)} <button type="button" class="btn-quiet" data-restart>Pick a time again</button>`;
        wireRestart(errEl);
      } else {
        errEl.textContent = err.message;
      }
      errEl.classList.remove('hidden');
    }
  }

  async function onPaySubmit(e) {
    e.preventDefault();
    if (!state.hold) return;
    if (state.stripe) return startStripeCheckout();

    const number = $('card-number').value.replace(/\D/g, '');
    const expiry = $('card-expiry').value.trim();
    const cvc = $('card-cvc').value.replace(/\D/g, '');
    const errEl = $('pay-error');
    errEl.classList.add('hidden');

    const problems = [];
    if (number.length < 15 || number.length > 16) problems.push(['card-number', 'Enter a valid card number.']);
    const exp = expiry.match(/^(\d{1,2})\s*\/\s*(\d{2})$/);
    if (!exp || Number(exp[1]) < 1 || Number(exp[1]) > 12) problems.push(['card-expiry', 'Enter the expiry as MM / YY.']);
    else if (new Date(2000 + Number(exp[2]), Number(exp[1]), 1) <= new Date()) problems.push(['card-expiry', 'That card has expired.']);
    if (cvc.length < 3) problems.push(['card-cvc', 'Enter the security code.']);

    ['card-number', 'card-expiry', 'card-cvc'].forEach((id) => $(id).classList.remove('invalid'));
    if (problems.length) {
      problems.forEach(([id]) => $(id).classList.add('invalid'));
      errEl.textContent = problems[0][1];
      errEl.classList.remove('hidden');
      $(problems[0][0]).focus();
      return;
    }

    const btn = $('pay-btn');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span>Taking deposit…';

    try {
      const res = await GR.api(`/api/bookings/${state.hold.id}/pay`, {
        method: 'POST',
        body: JSON.stringify({ card_number: number, expiry, cvc }),
      });
      stopTimer();
      state.hold = res.booking;
      renderConfirmation(res.booking);
      showStep(4);
    } catch (err) {
      if (err.status === 409) {
        stopTimer();
        setHold('Hold expired', true);
        errEl.innerHTML = `${GR.esc(err.message)} <button type="button" class="btn-quiet" data-restart>Pick a time again</button>`;
        errEl.classList.remove('hidden');
        wireRestart(errEl);
      } else {
        errEl.textContent = err.message;
        errEl.classList.remove('hidden');
        setPayEnabled(true);
      }
    }
  }

  function renderConfirmation(b) {
    const phone = state.details ? state.details.customer.phone : b.customer.phone;
    const balance = Math.max(0, b.price_cents - b.deposit_cents);
    $('confirm-area').innerHTML = `
      <div class="confirm-mark" aria-hidden="true">${CHECK}</div>
      <h2>You're booked.</h2>
      <p class="lede"><strong>${GR.esc(b.dog.name)}</strong> is in the diary for ${GR.longDate(b.date)}. A confirmation text is on its way to ${GR.esc(phone)}.</p>
      <div class="receipt">
        <div class="receipt-head">
          <span class="label">Booking</span>
          <span class="ref">${GR.esc(b.code)}</span>
        </div>
        <div class="receipt-body">
          <div class="receipt-row"><span>Groom</span><strong>${GR.esc(b.service_name)} · ${b.duration_min} min</strong></div>
          <div class="receipt-row"><span>When</span><strong>${GR.longDate(b.date)}, ${GR.prettyTime(b.start_time)} – ${GR.prettyTime(b.end_time)}</strong></div>
          <div class="receipt-row"><span>Dog</span><strong>${GR.esc(b.dog.name)}${b.dog.breed ? ` · ${GR.esc(b.dog.breed)}` : ''}</strong></div>
          <div class="receipt-row"><span>Deposit paid</span><strong>${GR.money(b.deposit_cents)}</strong></div>
          <div class="receipt-row"><span>Balance at the salon</span><strong>${GR.money(balance)}</strong></div>
        </div>
      </div>
      <div class="confirm-actions">
        <a class="btn btn-primary" href="/portal.html?phone=${encodeURIComponent(GR.phoneDigits(phone))}">View my bookings</a>
        <button class="btn btn-secondary" id="book-another" type="button">Book another groom</button>
      </div>
      <p class="confirm-foot">We'll text a reminder the day before. To change anything, call <a href="tel:5550100">555-0100</a> — that's Chis.</p>`;
  }

  // ------------------------------------------------------------- steps
  function showStep(n, scroll = true) {
    state.step = n;
    document.querySelectorAll('.step-panel').forEach((panel) => {
      panel.classList.toggle('is-active', Number(panel.dataset.step) === n);
    });
    const stepper = $('stepper');
    stepper.classList.toggle('hidden', n === 4);
    stepper.querySelectorAll('[data-pip]').forEach((pip) => {
      const num = Number(pip.dataset.pip);
      pip.classList.toggle('is-active', num === n);
      pip.classList.toggle('is-done', num < n);
    });
    if (scroll) document.getElementById('book').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
})();
