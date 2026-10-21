-- ============================================================================
-- GroomRoom — Supabase schema
-- Run this once in Supabase → SQL Editor (or: npm run db:push with a
-- SUPABASE_DB_URL in .env). Safe to run more than once.
-- ============================================================================

-- ---------------------------------------------------------------- customers
create table if not exists public.customers (
  id          bigint generated always as identity primary key,
  name        text        not null,
  phone       text        not null,
  phone_key   text        not null unique,          -- digits only, for lookup
  email       text,
  created_at  timestamptz not null default now()
);

-- --------------------------------------------------------------------- dogs
create table if not exists public.dogs (
  id          bigint generated always as identity primary key,
  customer_id bigint      not null references public.customers (id) on delete cascade,
  name        text        not null,
  breed       text,
  size        text,
  notes       text,
  created_at  timestamptz not null default now(),
  unique (customer_id, name)
);
create index if not exists idx_dogs_customer on public.dogs (customer_id);

-- ----------------------------------------------------------------- bookings
create table if not exists public.bookings (
  id              bigint generated always as identity primary key,
  code            text        not null unique,      -- GR-XXXX
  customer_id     bigint      not null references public.customers (id),
  dog_id          bigint      not null references public.dogs (id),
  service_id      text        not null,
  service_name    text        not null,
  price_cents     integer     not null check (price_cents >= 0),
  duration_min    integer     not null check (duration_min > 0),
  date            date        not null,
  start_time      time        not null,
  end_time        time        not null,
  start_min       integer     not null,             -- minutes from midnight
  end_min         integer     not null,
  status          text        not null default 'pending'
                    check (status in ('pending','confirmed','completed','cancelled','no_show','expired')),
  deposit_cents   integer     not null default 2900 check (deposit_cents >= 0),
  payment_status  text        not null default 'unpaid'
                    check (payment_status in ('unpaid','paid','refunded','failed')),
  payment_ref     text,
  hold_expires_at timestamptz,                      -- set while status = 'pending'
  reminder_due_at timestamptz,
  reminder_sent_at timestamptz,
  notes           text,
  source          text        not null default 'online'
                    check (source in ('online','manual')),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check (end_min > start_min)
);

create index if not exists idx_bookings_date      on public.bookings (date);
create index if not exists idx_bookings_customer  on public.bookings (customer_id);
create index if not exists idx_bookings_status    on public.bookings (status);
-- the hot path: "which bookings still own a slot on this date?"
create index if not exists idx_bookings_day_slot  on public.bookings (date, start_min, end_min)
  where status in ('pending','confirmed','completed');

-- ----------------------------------------------------------------- messages
create table if not exists public.messages (
  id          bigint generated always as identity primary key,
  booking_id  bigint references public.bookings (id) on delete set null,
  phone       text        not null,
  body        text        not null,
  kind        text        not null,                 -- confirmation | reminder | cancellation
  created_at  timestamptz not null default now()
);
create index if not exists idx_messages_booking on public.messages (booking_id);

-- ------------------------------------------------------- updated_at trigger
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_bookings_touch on public.bookings;
create trigger trg_bookings_touch
  before update on public.bookings
  for each row execute function public.touch_updated_at();

-- ============================================================================
-- Row Level Security
-- The Node server talks to Postgres with the service-role key, which bypasses
-- RLS. The anon/public key gets no access at all, so a browser holding the
-- anon key can never read another customer's bookings or phone numbers.
-- ============================================================================
alter table public.customers enable row level security;
alter table public.dogs      enable row level security;
alter table public.bookings  enable row level security;
alter table public.messages  enable row level security;

-- No policies are created on purpose. Add scoped ones later if the front end
-- ever talks to Supabase directly (e.g. auth.uid() = customer_id).

-- ------------------------------------------------------------------ grants
-- service_role exists on every Supabase project; guard it so the script also
-- runs cleanly against a plain Postgres instance.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant usage on schema public to service_role;
    grant all on all tables    in schema public to service_role;
    grant all on all sequences in schema public to service_role;
  end if;
end;
$$;
