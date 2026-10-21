'use strict';

/**
 * Checks the Supabase credentials in .env without writing anything.
 *
 *   npm run db:probe
 *
 * Prints the project host, which role the key carries, and which of the four
 * GroomRoom tables are reachable.
 */

require('../env');

const url = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const key = process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_KEY || '';

function describeKey(k) {
  if (!k) return 'missing';
  if (k.startsWith('sb_secret_')) return 'secret key (server-side)';
  if (k.startsWith('sb_publishable_')) return 'publishable key (browser-safe)';
  const parts = k.split('.');
  if (parts.length === 3) {
    try {
      const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
      return `JWT role=${payload.role}${payload.ref ? ` project=${payload.ref}` : ''}`;
    } catch (_) {
      return 'JWT (unreadable payload)';
    }
  }
  return 'unrecognised key format';
}

async function main() {
  if (!url || !key) {
    console.error(
      '\n  SUPABASE_URL and/or SUPABASE_SERVICE_KEY are not set in groomroom/.env.\n'
    );
    process.exit(1);
  }

  console.log('Project :', url);
  console.log('Key     :', describeKey(key));

  const headers = { apikey: key, Authorization: `Bearer ${key}` };

  const res = await fetch(`${url}/rest/v1/`, { headers });
  if (!res.ok) {
    console.error(`\n  REST endpoint returned ${res.status}. ${(await res.text()).slice(0, 200)}`);
    process.exit(1);
  }
  console.log('REST    : ok');

  for (const table of ['customers', 'dogs', 'bookings', 'messages']) {
    const r = await fetch(`${url}/rest/v1/${table}?select=*&limit=1`, {
      headers: { ...headers, Prefer: 'count=exact' },
    });
    if (r.ok) {
      const range = r.headers.get('content-range') || '';
      const total = range.split('/')[1] ?? '?';
      console.log(`  ${table.padEnd(10)} reachable, ${total} row(s)`);
    } else if (r.status === 404) {
      console.log(`  ${table.padEnd(10)} MISSING — run npm run db:push`);
    } else {
      console.log(`  ${table.padEnd(10)} error ${r.status} — ${(await r.text()).slice(0, 120)}`);
    }
  }
}

main().catch((err) => {
  console.error('Failed:', err.message);
  process.exit(1);
});
