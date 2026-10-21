-- ============================================================================
-- GroomRoom — accounts
-- Run once in Supabase → SQL Editor. Safe to run more than once.
--
-- Links a Supabase Auth user to the customer row that holds their bookings.
-- Without this, the app matches people by email address, which breaks if a
-- customer books with one email and signs in with another.
-- ============================================================================

alter table public.customers
  add column if not exists user_id uuid unique references auth.users (id) on delete set null;

create index if not exists idx_customers_user on public.customers (user_id);

comment on column public.customers.user_id is
  'Supabase Auth user. Set automatically the first time a customer signs in.';
