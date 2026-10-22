# GroomRoom

A production-shaped booking system for a one-chair dog grooming salon. Customers
pick a free slot, pay a **$30 deposit** through Stripe, and get a text reminder
the day before. The salon owner works from a private dashboard.

**[Live demo →](https://groomroom-one.vercel.app)** · installable as an Android app (PWA)

![GroomRoom home page](docs/screenshots/01-home.png)

## What this project demonstrates

A full vertical slice of a real web product — not a UI mock-up.

| Area | Implementation |
|---|---|
| **Frontend** | Hand-written HTML/CSS/JS, no framework, no build step. Responsive down to 360 px, verified at Pixel 7 viewport with zero horizontal overflow. Installable PWA with offline shell. |
| **Backend** | Node HTTP server built on the standard library only — `micro-http.js` is a ~330-line Express-compatible router (routing, `:params`, JSON bodies, static files, error handling). Zero required dependencies. |
| **Database** | Supabase (Postgres) over PostgREST. Four tables, atomic slot-locking, expired-hold sweeping. SQLite backend behind the same interface for offline work. |
| **Payments** | Stripe Checkout, embedded in-page. The server re-reads the session with the secret key before a booking is marked paid — the browser is never trusted. |
| **Auth** | Supabase GoTrue email codes, signed HMAC session cookie, role separation (`customer` vs `owner`), tamper-tested. |
| **SMS** | Twilio REST API. Confirmation, day-before reminder and cancellation texts, with a logged fallback when no sender is configured. |
| **Deployment** | Vercel serverless + Vercel Cron for the reminder sweep. Git-based deploys from a private GitHub repo. |
| **Testing** | Playwright browser flows (desktop + mobile), API contract tests, tamper and brute-force checks, secret scanning in git history. |

### Engineering decisions worth a look

- **No framework, deliberately.** `micro-http.js` was written to replace Express after the dev sandbox kept wiping `node_modules`. The app now starts with nothing installed — a useful constraint that made the HTTP layer explicit.
- **Payments verified server-side.** `POST /api/bookings/:id/confirm-checkout` re-reads the Stripe session; a hand-edited `?session_id=` cannot confirm a booking for free.
- **Slot locking is atomic.** `confirmPayment` is a conditional `PATCH` (`status=eq.pending`), so two simultaneous checkouts cannot both win.
- **The mock processor is hard-disabled** once a real Stripe key exists, so a stale browser tab cannot record a fake payment.
- **Serverless-aware.** Background timers are replaced by a cron endpoint on Vercel; the module exports a `(req, res)` handler instead of always calling `listen()`.

![Booking flow](docs/screenshots/02-booking.png)

## Screens

| | |
|---|---|
| ![Owner gate](docs/screenshots/03-owner-gate.png) | ![Mobile](docs/screenshots/04-mobile.png) |
| Owner dashboard behind a PIN gate | Installed on Android, standalone display |

## Installing on Android

The site is a PWA, so it installs like a native app — no Play Store, no APK.

1. Open the live link in Chrome
2. Tap **Install app** (or ⋮ → *Add to Home screen*)
3. It lands in the app drawer, launches fullscreen, keeps its own icon

`manifest.webmanifest` + `sw.js` handle this. The service worker caches the app
shell only — `/api/*` is never cached, because stale slots or a stale "you're
booked" page would be worse than no page.

## Just want to click around? (no install)

Run **`node build-demo.js`** to generate `GroomRoom-demo.html` — one self-contained file. Double-click it, or drag it into any browser. All three screens work, with an in-browser stand-in for the back end: book, pay the mock deposit, cancel, log into the owner dashboard, change bookings. Data lives in the browser and resets with the button at the top.

The version below is the real thing, with a server and a database.

## Run it on localhost

**Easiest way — one command:**

```bash
cd groomroom
./start.sh
```

There is **nothing to install**. The server uses Node's standard library only —
`micro-http.js` replaces Express — so `npm install` is not needed and a missing
`node_modules` can never stop the app from starting.

```bash
cd groomroom
./run.sh          # same thing, but restarts itself if it ever exits
```

Optional extras: `better-sqlite3` (only for the offline SQLite fallback) and
`pg` (only for `npm run db:probe`). Neither is needed when Supabase is configured.

Open **http://localhost:3000** in your browser. The database is created and seeded automatically on first run, so there's nothing else to set up. If you ever want the demo data reset, run `npm run seed -- --force`.

### Signing in

Customers and the owner sign in with an **emailed code** — no passwords.

- `/login.html` — enter an email, get a code, type it in
- Signed-in customers skip the phone lookup on **My bookings**
- The owner's email (set `OWNER_EMAIL` in `.env`) lands straight on the dashboard
- The owner PIN `1234` still works as a fallback

Google sign-in is wired up but switched off until you add a Google Cloud OAuth
client — see [`SUPABASE.md`](SUPABASE.md#enabling-google-later).

**No email? Use the code button.** The login page has a second button —
*"Show me a code instead — no email"*. It asks Supabase's admin API for a code
directly and fills it in for you, so it works even when the built-in mailer is
rate-limited (a couple of emails per hour). It is gated by `DEMO_LOGIN=1` in
`.env`; leave it off on a public deployment, or anyone could mint a code for
any address.

> **Required one-time step:** Supabase's default email template contains a link
> but no code. Add `{{ .Token }}` to the *Magic Link* template or there'll be
> nothing to type in. Details in [`SUPABASE.md`](SUPABASE.md#one-required-setting-put-the-code-in-the-email).

### Payments (Stripe)

The deposit is taken with **Stripe Checkout** — the hosted page, so card details
never touch this app or its database.

| Step | What happens |
|---|---|
| 1 | Customer picks a slot. The row is created `pending` with a 10-minute hold. |
| 2 | `POST /api/bookings/:id/checkout` extends the hold to 30 minutes and creates an **embedded** Checkout Session (`ui_mode=embedded_page`) for `min($30, price)`. |
| 3 | Stripe.js (`js.stripe.com/v3`) mounts the card form **inside the page** via `initEmbeddedCheckout`. No redirect, so it works inside an iframe. |
| 4 | On success Stripe returns to `/pay-return.html?booking=<id>&session_id=cs_…`, where the **server** re-reads the session with the secret key. Only if `payment_status = paid` does the booking flip to `confirmed`, with the `pi_…` id stored as the payment reference. |

If Stripe.js cannot load, the page falls back to **hosted Checkout** — a button
that opens `checkout.stripe.com` in a new tab, or shows the URL to copy when the
page is inside a sandboxed frame (hosted Checkout refuses to render in one).

The query string is never trusted: hand-editing `?session_id=` cannot confirm a
booking, because the server asks Stripe directly.

**Configuration** — one key in `.env`:

```bash
STRIPE_SECRET_KEY=sk_test_...
STRIPE_PUBLISHABLE_KEY=pk_test_...   # safe to expose; enables embedded checkout
```

With no key, the app falls back to the mock card form, so the demo still works
offline. The key is read only on the server (`stripe.js`); the browser receives
nothing but the Checkout URL.

**Test cards** — `4242 4242 4242 4242`, any future expiry, any CVC. Decline with
`4000 0000 0000 0002`.

**Stale tabs:** once a key is present, `POST /api/bookings/:id/pay` (the mock
processor) answers `409` instead of pretending to charge. A page left open from
before the switch can therefore not record a fake payment.

**Known gap:** confirmation happens on the return redirect. If a customer pays
and closes the tab before landing back, Stripe has the money but the booking
stays `pending`. The fix is a webhook (`checkout.session.completed`) — it needs
`STRIPE_WEBHOOK_SECRET` and a publicly reachable URL, so it is deliberately not
wired up yet.

### Text messages (Twilio)

The confirmation text, the day-before reminder and the cancellation text all go
through `sms.js` — Twilio's REST API over `fetch`, no npm package.

**Configuration** in `.env`:

```bash
TWILIO_ACCOUNT_SID=AC...
TWILIO_AUTH_TOKEN=...
TWILIO_FROM=+1...        # a number on YOUR Twilio account
TWILIO_DEFAULT_COUNTRY=IN # used to turn 98765 43210 into +91…
```

`sendText()` records every message in the `messages` table regardless. If
`TWILIO_FROM` is blank, texts are **logged, not sent** — the app never depends on
SMS being live, and a Twilio failure is logged rather than thrown, so a booking
is never lost because a text bounced.

Check the account and send a test:

```bash
node sms-test.js                 # account type, balance, senders, verified numbers
node sms-test.js +9198XXXXXXXX   # send a real text
```

**Trial accounts** can only text numbers verified in Twilio, and need a Twilio
number as the sender. Both are in the console under Phone Numbers.

### Where the data lives

By default everything is stored in **Supabase Postgres**. The connection details
sit in `groomroom/.env`:

```ini
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_SERVICE_KEY=sb_secret_...
```

If those two variables are blank the app falls back to the local SQLite file in
`data/` — handy for working offline, and nothing else changes. The server prints
which one it picked on startup:

```
Data: supabase → https://your-project.supabase.co
```

or

```
Data: sqlite
```

Setup, schema and troubleshooting live in [`SUPABASE.md`](SUPABASE.md).

| Screen | URL |
|---|---|
| Booking page (customers) | http://localhost:3000/ |
| My bookings | http://localhost:3000/portal.html |
| Owner dashboard | http://localhost:3000/dashboard.html |

> Running inside this workspace? The app is already live in the preview panel — that preview *is* localhost:3000, proxied for your browser. Just open it; nothing to install.

- **Owner PIN:** `1234` (change with `OWNER_PIN=...`)
- **Demo phone numbers:** `555-0142` (Maya Patel), `555-0177`, `555-0193`, `555-0110`, `555-0128`
- **Test card:** `4242 4242 4242 4242`, any future expiry, any CVC. A card ending `0002` is declined on purpose.

`npm run seed -- --force` wipes and reseeds. Data lives in `data/groomroom.db` (SQLite), created automatically.

## Screens

| Page | File | What it does |
|---|---|---|
| Booking | `/` | Service → day → time → details → deposit → confirmation. Live availability, 10-minute hold, mock card payment. |
| My bookings | `/portal.html` | Phone-number lookup, upcoming/past appointments, cancel with the 24-hour refund rule. |
| Owner dashboard | `/dashboard.html` | PIN gate, day agenda, week view, searchable bookings, customers & dogs, text log, add Booking for phone-ins. |

## How the back end works

1. **`GET /api/availability`** — generates slots from opening hours, subtracts bookings (including the 15-minute clean-down buffer), and hides past/too-soon times.
2. **`POST /api/bookings/hold`** — re-checks inside a transaction, upserts customer + dog, writes a `pending` booking with a 10-minute hold. A second customer hitting the same slot gets `409`.
3. **`POST /api/bookings/:id/pay`** — mock card processor, flips the booking to `confirmed` and records a `mock_pi_…` reference. Double-pay returns `409`, an expired hold returns `409`.
4. **`POST /api/bookings/:id/cancel`** — cancels and refunds if more than 24 hours out.
5. **Background worker (every 15s)** — expires abandoned holds so slots go back on sale, and sends the day-before reminder once each confirmed booking crosses its 24-hour mark.
6. **Every text is logged** to the `messages` table and shown on the dashboard's **Texts** tab.

Owner routes are under `/api/owner/*` and need the `x-owner-pin` header.

## Database (the pantry)

- **customers** — name, phone (+ normalised `phone_key` for lookup), email
- **dogs** — name, breed, size, notes, linked to a customer
- **bookings** — customer + dog, service snapshot, price, date/time, status (`pending → confirmed → completed | no_show | cancelled | expired`), deposit + payment ref, reminder timestamps
- **messages** — every confirmation, reminder and cancellation sent

## Swapping the demo bits for real ones

- **Payments:** done — Stripe Checkout, $30 deposit. See the section below.
- **SMS:** `sendText()` in `server.js` is the single choke point — point it at Twilio and the text log still works.

## Not built yet (next in PLAN.md)

Google Calendar sync, loyalty card, online balance payment and tipping, waitlist.
