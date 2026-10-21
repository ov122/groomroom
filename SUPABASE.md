# Connecting GroomRoom to Supabase

Two phases: **you** create the project and hand me two values; **I** move the
app onto it. Everything below is one-time.

---

## Phase 1 — create the project (about 5 minutes)

### 1. Make the project

1. Go to **https://supabase.com/dashboard** and sign in (GitHub or email).
2. **New project**.
3. Fill in:
   - **Name** — `groomroom`
   - **Database password** — generate one and **save it somewhere safe**. You
     need it for the connection string; it is not the same as your login.
   - **Region** — **Mumbai (ap-south-1)** is the closest to Kerala. Singapore
     is the fallback if Mumbai is full.
   - **Plan** — Free is fine.
4. **Create new project** and wait ~2 minutes while it provisions.

### 2. Create the tables

Once the dashboard is ready:

1. Left sidebar → **SQL Editor** → **New query**.
2. Open [`supabase/schema.sql`](supabase/schema.sql) from this repo, copy the
   whole file, paste it in, and press **Run** (or ⌘/Ctrl + Enter).
3. You should see “Success. No rows returned”.

It creates four tables — `customers`, `dogs`, `bookings` and `messages` — plus
indexes, a `updated_at` trigger, and Row Level Security locked down so a
browser key can never read another customer's phone number.

The script is idempotent: running it twice is safe.

### 3. Send me two values

1. Left sidebar → **Project Settings** → **API** (or **API keys**).
2. Copy:
   - **Project URL** — looks like `https://abcdefghijklmnop.supabase.co`
   - **Secret key** — labelled `service_role` on older projects, or
     `sb_secret_…` on newer ones.

> ⚠️ The **service_role / secret** key bypasses Row Level Security. It is for
> the server only. Never put it in `index.html`, `book.js`, or anything the
> browser downloads. The app keeps it in `.env`, and `.env` is git-ignored.

You do **not** need the `anon` / publishable key — the browser never talks to
Supabase directly in this design. The booking form posts to the existing
Express API, which is what talks to Postgres.

### 4. Put them in `.env`

```bash
cd groomroom
cp .env.example .env
```

Then edit `.env`:

```ini
SUPABASE_URL=https://abcdefghijklmnop.supabase.co
SUPABASE_SERVICE_KEY=eyJhbGciOi...        # or sb_secret_...
```

Optionally add the connection string so `npm run db:push` can create tables
from the terminal instead of the SQL Editor:

```ini
SUPABASE_DB_URL=postgresql://postgres.abcdefghijklmnop:PASSWORD@aws-0-ap-south-1.pooler.supabase.com:5432/postgres
```

Project Settings → Database → **Connection string** → **URI**. Substitute your
database password. If it contains `@`, `#` or `:`, URL-encode it.

### 5. Check it

```bash
npm install
npm run db:probe
```

Expected output:

```
Project : https://abcdefghijklmnop.supabase.co
Key     : JWT role=service_role
REST    : ok
  customers  reachable, 0 row(s)
  dogs       reachable, 0 row(s)
  bookings   reachable, 0 row(s)
  messages   reachable, 0 row(s)
```

If a table says `MISSING`, re-run step 2.

---

## Phase 2 — done

The app now runs on Supabase. What changed:

| File | Role |
|---|---|
| `store/index.js` | Picks the backend, exposes one async interface |
| `store/supabase.js` | PostgREST client (plain `fetch` — new-style `sb_secret_` keys must go in the `apikey` header only) |
| `store/sqlite.js` | The original local backend, used when `.env` is blank |
| `store/shape.js` | Normalises rows so both backends look identical to the app |
| `dates.js` | Date helpers, split out so Supabase mode never loads better-sqlite3 |
| `supabase/probe.js` | `npm run db:probe` — verify the connection |
| `supabase/apply-schema.js` | `npm run db:push` — apply the schema from the terminal |

`server.js` and `availability.js` only import the store, so the REST API and the
front end are unchanged.

### Behaviour notes

- **Payment is atomic.** Confirming a deposit is a single compare-and-swap: the
  update only lands if the row is still `pending` and the hold has not lapsed.
  Two tabs racing on one hold can't both be charged.
- **Hold races are caught.** After inserting a hold, the day is re-read; if a
  simultaneous request grabbed the same window, the later row is expired and
  the customer is asked to pick again.
- **Search runs in JS.** PostgREST can't filter across joined tables in one
  request, and a salon diary is small. `server.js` still exposes the same API.
- **Jobs** (expiring holds, sending the day-before text) run on the same
  15-second timer as before.

### Recommended hardening (optional)

Postgres can enforce "no two appointments overlap" at the database level, so a
bug can never double-book even if the app logic is bypassed:

```sql
create extension if not exists btree_gist;

alter table public.bookings
  add constraint bookings_no_overlap
  exclude using gist (
    date with =,
    int4range(start_min, end_min + 15) with &&   -- 15-minute buffer, as in the app
  ) where (status in ('confirmed', 'completed'));
```

Run it in the SQL Editor. The app already prevents overlaps; this makes it a
database guarantee. Add it before taking real bookings.

## Accounts (email code + Google)

Customers and the owner sign in through **Supabase Auth**. The browser never
holds a Supabase key: it posts to `/api/auth/*`, the server calls GoTrue with the
service key, and the browser gets a signed, HttpOnly cookie.

| Route | Purpose |
|---|---|
| `POST /api/auth/otp` | Email a sign-in code |
| `POST /api/auth/verify` | Exchange the code for a session cookie |
| `POST /api/auth/session` | Verify an OAuth token (used by the Google callback) |
| `GET /api/auth/me` | Who is signed in, and whether they're the owner |
| `POST /api/auth/logout` | Clear the cookie |
| `GET /api/auth/google` | Start the Google handshake (501 until enabled) |

### One required setting: put the code in the email

Supabase's default **Magic Link** template only contains a link. The app expects
a code, so:

1. Supabase → **Authentication** → **Emails** → **Magic Link**
2. Make sure the body contains `{{ .Token }}`, for example:

```html
<h2>Your GroomRoom code</h2>
<p>Type this in to sign in:</p>
<p style="font-size:28px;letter-spacing:6px"><b>{{ .Token }}</b></p>
```

3. Save.

Without this, the email arrives with a link but no code, and there's nothing to
type into the form.

The code length is whatever the project is set to (this one issues 8 digits).
The form accepts 6–10.

### Why the emailed link goes to `localhost:3000`

Supabase builds every sign-in email link with the project's **Site URL**
(Authentication → URL Configuration), which defaults to `http://localhost:3000`.
That address only exists on the machine running the server — click it on your
phone or laptop and the browser says *"refused to connect"*.

Two fixes, and you want both:

1. **Use the code, not the link.** The email contains a short number. Type that
   into the sign-in screen. It works from any device because nothing has to
   reach a URL — the number is posted to the server. The page now says this
   directly, and a dead link lands on a clear "that link expired, ask for a new
   code" message instead of a blank error page.

2. **Point the Site URL at the real address.** In Supabase: **Authentication →
   URL Configuration**:
   - **Site URL** — `https://<your-app-address>`
   - **Redirect URLs** — add `https://<your-app-address>/auth-callback.html`

   The app address changes every time the preview restarts, so copy the current
   one from the preview panel. For anything permanent, deploy the app somewhere
   with a stable domain.

Until the Site URL points somewhere real, the link in the email will always be
useless — that is a project setting, not something the app can override.

### Tell it which email is Chis

In `groomroom/.env`:

```ini
OWNER_EMAIL=chis@example.com
```

Comma-separate for more than one. Anyone signing in with that address lands on
`/dashboard.html` with owner rights; everyone else is a customer.

Leave it blank and the dashboard falls back to the PIN (`1234`). The PIN keeps
working either way, so you can't lock yourself out while email is being set up.

### Enabling Google later

1. **Google Cloud Console** → APIs & Services → Credentials → *Create credentials*
   → *OAuth client ID* → *Web application*.
   - Authorised JavaScript origin: `https://<project-ref>.supabase.co`
   - Authorised redirect URI: `https://<project-ref>.supabase.co/auth/v1/callback`
2. Copy the **Client ID** and **Client secret**.
3. Supabase → **Authentication** → **Providers** → **Google** → enable, paste both,
   save.
4. Supabase → **Authentication** → **URL Configuration** → add your app's address
   (e.g. `https://your-site.com/auth-callback.html`) to **Redirect URLs**.
5. Add the browser key to `.env` (safe to expose — it's designed for browsers):

```ini
SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
```

The "Continue with Google" button appears by itself once the provider reports
enabled — no redeploy needed, the page asks the server each time.

### Email rate limits

The built-in mailer allows only a couple of messages an hour, which is fine for
testing and useless for real customers. Before launch, connect your own SMTP
(Resend, Postmark, Brevo) in **Authentication → Emails → SMTP Settings**.

### What accounts change

- Customers who sign in skip the phone lookup — `/portal.html` lists their
  bookings directly and the form pre-fills their details.
- Bookings are still tied to a **customer row**, not to an auth user. On first
  sign-in the app links the two by email, and to `customers.user_id` if you have
  run [`auth-schema.sql`](supabase/auth-schema.sql).
- Guests can still book with just a phone number, exactly as before.

### Known trade-off

`GET /api/bookings?phone=…` still lets anyone who knows a phone number see that
customer's bookings, because that's the guest flow from the original brief.
Accounts did not tighten it. If you'd rather require sign-in to view bookings,
say so and it's a small change — the guest path can stay as "book, don't manage".

## Notes

- **Free projects pause** after ~1 week of inactivity. The first request wakes
  them in a few seconds.
- **Row Level Security** is on for all four tables with no permissive policies.
  That is deliberate: the browser has no direct access. If the front end ever
  talks to Supabase directly, add scoped policies first.
- **Backups** — the free tier keeps daily backups for 7 days. For real customer
  data on a paid plan, enable PITR.

## Signing in when email is rate-limited

Supabase's built-in mailer allows only a handful of emails per hour, and the
project currently has no SMTP of its own. Two consequences:

- `POST /api/auth/otp` starts returning **429** after a couple of requests.
- The emailed **link** points at the project's Site URL, which is still
  `http://localhost:3000`. That address only exists on the machine running the
  server, so on any other computer the link gives `ERR_CONNECTION_REFUSED`. It
  also usually arrives already spent, because mail clients prefetch links.

So the login page offers a second path:

```
POST /api/auth/demo-code   { email }
→ { code, email }
```

It calls GoTrue's `/admin/generate_link` (service key) and returns `email_otp`
without sending mail. The page shows the code and fills it in.

**Gate:** `DEMO_LOGIN=1` in `.env`. With anything else the route answers 404 and
the button disappears — do this before the salon goes public.

To fix email properly:

1. **Authentication → Emails → Magic Link** — add `{{ .Token }}` to the body so
   the email contains a number instead of only a link.
2. **Authentication → URL Configuration → Site URL** — point it at the deployed
   domain. Links then work; until then, use the code.
3. **Project Settings → Auth → SMTP** — add a real SMTP provider to lift the
   hourly limit.

