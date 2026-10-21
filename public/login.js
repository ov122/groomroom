/* GroomRoom — email code + Google sign in */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const next = params.get('next') || '';

  const state = { email: '', busy: false, demo: false };

  init();

  async function init() {
    // Already signed in? Go where they were headed.
    try {
      const me = await GR.api('/api/auth/me');
      if (me.signedIn) return go(me.role);
      if (me.providers && me.providers.google) {
        $('google-btn').hidden = false;
        $('google-divider').hidden = false;
      }
      // The demo CTA renders visible by default so a slow/failed /api/auth/me
      // never hides it; only an explicit "off" from the server removes it.
      const demoOn = me.demo_login !== false;
      state.demo = demoOn;
      ['demo-tip', 'demo-or', 'demo-btn'].forEach((id) => {
        const el = $(id);
        if (el) el.hidden = !demoOn;
      });
    } catch (_) {
      /* not fatal — the form still works */
    }

    $('email-form').addEventListener('submit', onEmail);
    $('code-form').addEventListener('submit', onCode);
    $('back-btn').addEventListener('click', backToEmail);
    $('resend-btn').addEventListener('click', resend);
    $('google-btn').addEventListener('click', onGoogle);
    const demoBtn = $('demo-btn');
    if (demoBtn) demoBtn.addEventListener('click', onDemoCode);

    // Arrived from a dead magic link?
    if (new URLSearchParams(location.search).get('expired')) {
      const box = $('auth-notice');
      if (box) {
        box.hidden = false;
        box.innerHTML = '<b>That sign-in link has expired.</b> Links can only be used once and last about an hour. Ask for a new code below.';
      }
    }

    $('auth-email').focus();
  }

  function go(role) {
    if (next) return (location.href = next);
    location.href = role === 'owner' ? '/dashboard.html' : '/portal.html';
  }

  function busy(button, on, label) {
    state.busy = on;
    button.disabled = on;
    if (on) {
      button.dataset.label = button.textContent;
      button.innerHTML = `<span class="spinner"></span>${label || 'Working…'}`;
    } else if (button.dataset.label) {
      button.textContent = button.dataset.label;
    }
  }

  async function onEmail(e) {
    e.preventDefault();
    if (state.busy) return;

    const email = $('auth-email').value.trim().toLowerCase();
    const err = $('email-error');
    err.textContent = '';
    $('auth-email').classList.remove('invalid');

    if (!/^\S+@\S+\.\S+$/.test(email)) {
      $('auth-email').classList.add('invalid');
      err.textContent = 'Enter a valid email address.';
      $('auth-email').focus();
      return;
    }

    const btn = $('email-btn');
    busy(btn, true, 'Sending…');
    try {
      await GR.api('/api/auth/otp', { method: 'POST', body: JSON.stringify({ email }) });
      state.email = email;
      $('code-email').textContent = email;
      $('step-email').hidden = true;
      $('step-code').hidden = false;
      $('otp').value = '';
      $('otp').focus();
      GR.toast('Code sent — check your inbox.');
    } catch (error) {
      err.textContent = error.message;
      $('auth-email').classList.add('invalid');
    } finally {
      busy(btn, false);
    }
  }

  async function onCode(e) {
    e.preventDefault();
    if (state.busy) return;

    const token = $('otp').value.replace(/\D/g, '');
    const err = $('code-error');
    err.textContent = '';
    $('otp').classList.remove('invalid');

    if (token.length < 6) {
      $('otp').classList.add('invalid');
      err.textContent = 'Enter the full code from the email.';
      $('otp').focus();
      return;
    }

    const btn = $('code-btn');
    busy(btn, true, 'Signing in…');
    try {
      const res = await GR.api('/api/auth/verify', {
        method: 'POST',
        body: JSON.stringify({ email: state.email, token }),
      });
      go(res.role);
    } catch (error) {
      err.textContent = error.message;
      $('otp').classList.add('invalid');
      $('otp').select();
    } finally {
      busy(btn, false);
    }
  }

  async function resend() {
    const btn = $('resend-btn');
    btn.disabled = true;
    try {
      await GR.api('/api/auth/otp', { method: 'POST', body: JSON.stringify({ email: state.email }) });
      GR.toast('Another code is on its way.');
    } catch (error) {
      $('code-error').textContent = error.message;
    } finally {
      setTimeout(() => { btn.disabled = false; }, 4000);
    }
  }

  function backToEmail() {
    const h2 = $('step-code-h2');
    const sub = $('step-code-sub');
    if (h2) h2.textContent = 'Check your email.';
    if (sub) sub.innerHTML = 'We sent a sign-in code to <b id="code-email">you@example.com</b>. It expires after a while — request a fresh one if it goes stale.';
    const box = $('demo-code-box');
    if (box) box.hidden = true;
    $('step-code').hidden = true;
    $('step-email').hidden = false;
    $('code-error').textContent = '';
    $('auth-email').focus();
  }

  async function onDemoCode() {
    const email = $('auth-email').value.trim().toLowerCase();
    const err = $('email-error');
    err.textContent = '';
    $('auth-email').classList.remove('invalid');

    if (!/^\S+@\S+\.\S+$/.test(email)) {
      $('auth-email').classList.add('invalid');
      err.textContent = 'Enter your email first, then ask for a code.';
      $('auth-email').focus();
      return;
    }

    const btn = $('demo-btn');
    btn.disabled = true;
    btn.textContent = 'Making a code…';
    try {
      const res = await GR.api('/api/auth/demo-code', {
        method: 'POST',
        body: JSON.stringify({ email }),
      });
      state.email = email;
      $('code-email').textContent = email;
      $('step-email').hidden = true;
      $('step-code').hidden = false;

      const box = $('demo-code-box');
      if (box) {
        box.hidden = false;
        box.querySelector('.code').textContent = res.code;
      }
      const h2 = $('step-code-h2');
      const sub = $('step-code-sub');
      if (h2) h2.textContent = 'Your code is ready.';
      if (sub) sub.innerHTML = 'This demo project has no mailer, so we made the code for <b id="code-email">' +
        email.replace(/[<>&]/g, '') + '</b>. It is already filled in — press Sign in.';
      $('otp').value = res.code;
      $('otp').focus();
    } catch (e) {
      err.textContent = e.message || 'Could not make a code. Use "Email me a code" instead.';
    } finally {
      btn.disabled = false;
      btn.innerHTML = 'Show me a code instead — no email';
    }
  }

  async function onGoogle() {
    // Server-side redirect so the Supabase secret key never appears in a URL.
    window.location.href = '/api/auth/google';
  }
})();
