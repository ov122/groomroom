'use strict';

/**
 * Applies supabase/schema.sql to the Supabase Postgres database.
 *
 *   npm run db:push
 *
 * Needs a Postgres connection string in .env:
 *   SUPABASE_DB_URL=postgresql://postgres.[ref]:[password]@aws-0-[region].pooler.supabase.com:5432/postgres
 *
 * Find it in Supabase → Project Settings → Database → Connection string → URI.
 * If you don't have it, paste supabase/schema.sql into the SQL Editor instead.
 */

const fs = require('fs');
const path = require('path');
require('../env');

const SQL_PATH = path.join(__dirname, 'schema.sql');
const url =
  process.env.SUPABASE_DB_URL ||
  process.env.DATABASE_URL ||
  process.env.POSTGRES_URL ||
  '';

async function main() {
  if (!url) {
    console.error(
      [
        '',
        '  No Postgres connection string found.',
        '',
        '  Add this line to groomroom/.env:',
        '    SUPABASE_DB_URL=postgresql://postgres.[ref]:[password]@...pooler.supabase.com:5432/postgres',
        '',
        '  (Supabase → Project Settings → Database → Connection string → URI)',
        '',
        `  Or open ${SQL_PATH} and paste its contents into Supabase → SQL Editor → Run.`,
        '',
      ].join('\n')
    );
    process.exit(1);
  }

  let pg;
  try {
    pg = require('pg');
  } catch (_) {
    console.error('Missing dependency. Run: npm install pg');
    process.exit(1);
  }

  const sql = fs.readFileSync(SQL_PATH, 'utf8');
  const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });

  await client.connect();
  console.log('Connected. Applying schema…');
  await client.query(sql);

  const { rows } = await client.query(`
    select table_name
    from information_schema.tables
    where table_schema = 'public'
      and table_name in ('customers','dogs','bookings','messages')
    order by table_name
  `);
  const counts = {};
  for (const { table_name } of rows) {
    const r = await client.query(`select count(*)::int as n from public.${table_name}`);
    counts[table_name] = r.rows[0].n;
  }

  console.log('Tables ready:', counts);
  await client.end();
}

main().catch((err) => {
  console.error('Failed:', err.message);
  process.exit(1);
});
