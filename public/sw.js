'use strict';

/**
 * GroomRoom service worker.
 *
 * Deliberately conservative. A booking app must never show a stale price, a
 * stale slot or — worst of all — a cached "you're booked" page that isn't true.
 * So:
 *
 *   /api/*        never cached, never intercepted. Always the network.
 *   HTML          network first, cache only as an offline fallback.
 *   static assets cache first (they are versioned with ?v= or content-stable).
 *
 * Bump CACHE when the shell changes; old caches are dropped on activate.
 */

const CACHE = 'groomroom-v1';

// The shell only — small, static, safe to hold offline.
const SHELL = [
  '/',
  '/index.html',
  '/styles.css?v=2',
  '/common.js?v=2',
  '/book.js?v=2',
  '/portal.html',
  '/portal.js?v=2',
  '/login.html',
  '/login.js?v=2',
  '/dashboard.html',
  '/dashboard.js?v=2',
  '/pay-return.html',
  '/pay-return.js?v=2',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/hero-photo.jpg',
  '/studio-photo.jpg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      // One missing file must not fail the whole install.
      .then((cache) => Promise.allSettled(SHELL.map((url) => cache.add(url))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;

  // Only GET is ever cached; POST/PATCH must reach the server.
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Never touch the API — bookings, availability and payments must be live.
  if (url.origin === self.location.origin && url.pathname.startsWith('/api/')) return;

  // Third-party (Stripe.js, Stripe iframes) — leave to the browser.
  if (url.origin !== self.location.origin) return;

  const isHTML =
    request.mode === 'navigate' ||
    (request.headers.get('accept') || '').includes('text/html');

  if (isHTML) {
    // Network first: the freshest page wins, cache is only for offline.
    event.respondWith(
      fetch(request)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(request, copy)).catch(() => {});
          return res;
        })
        .catch(() =>
          caches
            .match(request)
            .then((hit) => hit || caches.match('/index.html'))
            .then((fallback) => fallback || offlinePage())
        )
    );
    return;
  }

  // Static assets: cache first, refresh quietly in the background.
  event.respondWith(
    caches.match(request).then((hit) => {
      if (hit) return hit;
      return fetch(request).then((res) => {
        if (res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(request, copy)).catch(() => {});
        }
        return res;
      });
    })
  );
});

function offlinePage() {
  return new Response(
    `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
     <title>Offline — GroomRoom</title>
     <body style="margin:0;font:16px/1.6 system-ui;background:#faf7f0;color:#191914;
                  display:grid;place-items:center;min-height:100vh;text-align:center;padding:24px">
       <div>
         <div style="width:56px;height:56px;border-radius:50%;background:#16382a;
                     display:grid;place-items:center;margin:0 auto 20px;color:#f7f3e9;font-size:26px">!</div>
         <h1 style="font-size:22px;margin:0 0 8px">You're offline</h1>
         <p style="margin:0 0 20px;color:#6b6b60">Bookings need a connection, so we can't show
            live times right now.</p>
         <button onclick="location.reload()"
                 style="font:inherit;background:#16382a;color:#f7f3e9;border:0;border-radius:6px;
                        padding:12px 20px;cursor:pointer">Try again</button>
       </div>
     </body>`,
    { headers: { 'Content-Type': 'text/html; charset=utf-8' } }
  );
}
