'use strict';
/* Builds a single-file, offline version of GroomRoom: /home/user/GroomRoom-demo.html
   Same markup, CSS and front-end code as the real app; the API is mocked in the browser. */

const fs = require('fs');
const path = require('path');

const root = __dirname;
const pub = path.join(root, 'public');

const read = (p) => fs.readFileSync(p, 'utf8');

function between(source, startNeedle, endNeedle) {
  const start = source.indexOf(startNeedle);
  if (start === -1) throw new Error(`Missing start marker: ${startNeedle}`);
  const end = source.indexOf(endNeedle, start);
  if (end === -1) throw new Error(`Missing end marker: ${endNeedle}`);
  return source.slice(start, end);
}

const css = read(path.join(pub, 'styles.css'));
const commonJs = read(path.join(pub, 'common.js'));
const bookJs = read(path.join(pub, 'book.js'));
const portalJs = read(path.join(pub, 'portal.js'));
const dashJs = read(path.join(pub, 'dashboard.js'));
const demoApi = read(path.join(root, 'demo', 'demo-api.js'));

const indexHtml = read(path.join(pub, 'index.html'));
const portalHtml = read(path.join(pub, 'portal.html'));
const dashHtml = read(path.join(pub, 'dashboard.html'));

const bookingMain = between(indexHtml, '<main>', '</main>');
const portalMain = between(portalHtml, '<main>', '</main>');
const cancelModal = between(portalHtml, '<div class="modal-backdrop" id="cancel-modal"', '<div class="toast-stack"></div>');
const gate = between(dashHtml, '<div class="gate" id="gate">', '<main class="owner-main');
const ownerMain = between(dashHtml, '<main class="owner-main', '</main>') + '</main>';
const addModal = between(dashHtml, '<div class="modal-backdrop" id="add-modal"', '<div class="toast-stack"></div>');

const heroB64 = fs.readFileSync(path.join(pub, 'hero-photo.jpg')).toString('base64');
const studioB64 = fs.readFileSync(path.join(pub, 'studio-photo.jpg')).toString('base64');
const bookingMainWithHero = bookingMain
  .replace('src="/hero-photo.jpg"', `src="data:image/jpeg;base64,${heroB64}"`)
  .replace('src="/studio-photo.jpg"', `src="data:image/jpeg;base64,${studioB64}"`);

const BRAND_SVG = '<svg viewBox="0 0 24 24" fill="currentColor"><ellipse cx="12" cy="16.6" rx="4.6" ry="3.9"/><circle cx="6.1" cy="11.5" r="2.4"/><circle cx="10.1" cy="7.6" r="2.4"/><circle cx="14.9" cy="7.6" r="2.4"/><circle cx="18.8" cy="11.5" r="2.4"/></svg>';

const demoCss = `
/* ---------- offline demo shell ---------- */
.demo-nav { border-bottom: 1px solid var(--line); }
.demo-nav .brand { background: none; border: 0; padding: 0; cursor: pointer; text-align: left; }
.demo-nav .nav-inner { gap: 24px; }
.demo-nav .nav-link { background: none; border: 0; border-bottom: 1px solid transparent; padding: 4px 0; font-size: 13.5px; font-weight: 500; color: var(--ink-2); cursor: pointer; }
.demo-nav .nav-link:hover { color: var(--ink); border-bottom-color: var(--line-2); }
.demo-nav .nav-link.active { color: var(--ink); border-bottom-color: var(--green); }
.demo-strip {
  background: var(--paper-2); border-bottom: 1px solid var(--line); color: var(--muted);
  font-size: 11.5px; padding: 7px 16px; display: flex; gap: 8px 12px; justify-content: center;
  align-items: center; flex-wrap: wrap; text-align: center;
}
.demo-strip b { color: var(--ink-2); font-weight: 600; }
.demo-strip--offline { background: #fbf2e2; border-bottom-color: #e8d9b8; color: #7a5f2a; }
.demo-strip--offline b { color: #5d4618; }
.demo-strip-hint { color: #8a6f3a; }
.demo-strip button {
  background: #fff; border: 1px solid var(--line-2); color: var(--ink-2);
  border-radius: 2px; padding: 2px 9px; font: inherit; font-size: 10.5px; font-weight: 600;
  letter-spacing: 0.08em; text-transform: uppercase; cursor: pointer;
}
.demo-strip button:hover { border-color: var(--ink-2); color: var(--ink); }
.demo-page { min-height: 60vh; }
.demo-page[data-page="owner"] { background: #f6f3ec; }
.demo-page[data-page="owner"] .gate { min-height: 62vh; }
.demo-owner-bar {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding: 14px 0 0; width: var(--page); margin-inline: auto;
  font-size: 10.5px; font-weight: 600; letter-spacing: 0.16em; text-transform: uppercase; color: var(--muted);
}
@media (max-width: 760px) {
  .demo-nav .nav-links { gap: 18px; }
  .demo-nav .nav-link { display: block; font-size: 12.5px; }
}
`;

const shellJs = `
(function () {
  'use strict';
  var pages = { book: 'Booking page', portal: 'My bookings', owner: 'Owner dashboard' };

  function go(page) {
    document.querySelectorAll('.demo-page').forEach(function (el) {
      el.classList.toggle('hidden', el.dataset.page !== page);
    });
    document.querySelectorAll('.demo-nav [data-demo-tab]').forEach(function (b) {
      b.classList.toggle('active', b.dataset.demoTab === page);
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  document.querySelectorAll('.demo-nav [data-demo-tab]').forEach(function (b) {
    b.addEventListener('click', function () { go(b.dataset.demoTab); });
  });

  document.addEventListener('click', function (e) {
    var a = e.target.closest('a[href]');
    if (!a) return;
    var href = a.getAttribute('href') || '';
    if (!href.startsWith('/')) return;
    if (href === '/' || href === '/#book') {
      e.preventDefault();
      go('book');
      var book = document.getElementById('book');
      if (book) book.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    if (href.indexOf('/portal.html') === 0) {
      e.preventDefault();
      go('portal');
      var phone = '';
      try { phone = new URL(href, location.href).searchParams.get('phone') || ''; } catch (_) {}
      var input = document.getElementById('lookup-phone');
      if (phone && input) {
        input.value = phone;
        var form = document.getElementById('lookup-form');
        if (form) form.requestSubmit ? form.requestSubmit() : form.dispatchEvent(new Event('submit', { cancelable: true }));
      }
      return;
    }
    if (href.indexOf('/dashboard.html') === 0) {
      e.preventDefault();
      go('owner');
      return;
    }
    if (href.indexOf('/login.html') === 0) {
      // Accounts need the real server; the offline file is guest-only.
      e.preventDefault();
      if (window.GR && GR.toast) GR.toast('Sign-in needs the live app — this offline file books as a guest.', 'error');
      return;
    }
    if (href.indexOf('#') === 0) return;
    e.preventDefault();
  });

  var reset = document.getElementById('demo-reset');
  if (reset) reset.addEventListener('click', function () {
    if (window.GRDEMO) window.GRDEMO.reset();
    location.reload();
  });
})();
`;

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>GroomRoom — working demo</title>
<meta name="description" content="GroomRoom dog grooming booking app — a self-contained demo of the booking page, my bookings and the owner dashboard.">
<style>
${css}
${demoCss}
</style>
</head>
<body>

<header class="nav demo-nav">
  <div class="nav-inner">
    <button class="brand" type="button" data-demo-tab="book" aria-label="GroomRoom home">
      <span class="brand-mark" aria-hidden="true">${BRAND_SVG}</span>
      <span>Groom<em>Room</em></span>
    </button>
    <nav class="nav-links" aria-label="Demo sections">
      <button class="nav-link active" type="button" data-demo-tab="book">Book a groom</button>
      <button class="nav-link" type="button" data-demo-tab="portal">My bookings</button>
      <button class="nav-link" type="button" data-demo-tab="owner">Owner</button>
    </nav>
  </div>
</header>

<div class="demo-strip demo-strip--offline">
  <span><b>Offline demo file</b> — bookings are saved in <b>this browser only</b>, not to the salon's database.</span>
  <span class="demo-strip-hint">For the live salon, use the preview on port 3000.</span>
  <button type="button" id="demo-reset">Reset demo data</button>
</div>

<div class="demo-page" data-page="book">
${bookingMainWithHero}
</div>

<div class="demo-page hidden" data-page="portal">
${portalMain}
${cancelModal}
</div>

<div class="demo-page hidden" data-page="owner">
<div class="demo-owner-bar">
  <span>Owner dashboard</span>
  <button class="btn btn-secondary btn-sm hidden" id="logout" type="button">Log out</button>
</div>
${gate}
${ownerMain}
${addModal}
</div>

<div class="toast-stack"></div>

<script>
${demoApi}
</script>
<script>
${commonJs}
</script>
<script>
${bookJs}
</script>
<script>
${portalJs}
</script>
<script>
${dashJs}
</script>
<script>
${shellJs}
</script>
</body>
</html>
`;

const outPath = path.join('/home/user', 'GroomRoom-demo.html');
fs.writeFileSync(outPath, html);
fs.writeFileSync(path.join(pub, 'demo.html'), html);
console.log(`Wrote ${outPath} (${(html.length / 1024).toFixed(0)} KB)`);
console.log(`Also wrote ${path.join(pub, 'demo.html')} for local testing`);
