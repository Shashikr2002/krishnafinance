-- Run once in the SQL editor of a NEW Supabase project used only by this site
-- (never shared with any other client). Safe to run again.
create table if not exists public.leads (
  id uuid primary key default gen_random_uuid(),
  type text not null default 'loan' check (type in ('loan', 'job')),
  status text not null default 'new' check (status in ('new', 'contacted', 'in_progress', 'converted', 'rejected')),
  source text not null default 'website',
  name text not null,
  phone text not null,
  email text not null default '',
  city text not null default '',
  state text not null default '',
  amount_range text not null default '',
  details jsonb not null default '{}'::jsonb,   -- purpose / role / experience / message only
  consent boolean not null default false,
  notes text not null default '',
  sync jsonb not null default '{}'::jsonb,      -- result of Google Sheet / WhatsApp / call / email
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Older copies of this table: add the new columns.
alter table public.leads add column if not exists state text not null default '';
alter table public.leads add column if not exists amount_range text not null default '';
alter table public.leads add column if not exists consent boolean not null default false;
alter table public.leads add column if not exists sync jsonb not null default '{}'::jsonb;

create index if not exists leads_created_idx on public.leads (created_at desc, id);
create index if not exists leads_status_idx on public.leads (status, created_at desc);
create index if not exists leads_phone_idx on public.leads (phone);

-- Admin settings (Google Sheet link etc.). Same rule: server only.
create table if not exists public.settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.settings enable row level security;
revoke all on public.settings from anon, authenticated;

-- No public policies: only the server (service role key) can read or write.
alter table public.leads enable row level security;
revoke all on public.leads from anon, authenticated;

-- Job applications have their own steps (shortlist, interview, selected).
alter table public.leads drop constraint if exists leads_status_check;
alter table public.leads add constraint leads_status_check
  check (status in ('new', 'contacted', 'in_progress', 'converted', 'rejected', 'shortlisted', 'interview', 'selected'));

-- Admin panel team members (the owner logs in with ADMIN_USERNAME / ADMIN_PASSWORD from the server settings).
create table if not exists public.admin_users (
  id uuid primary key default gen_random_uuid(),
  username text not null unique,
  name text not null default '',
  role text not null default 'staff' check (role in ('admin', 'staff')),
  pass_hash text not null,                 -- PBKDF2-SHA256, never the password itself
  must_change boolean not null default true,
  active boolean not null default true,
  ver integer not null default 1,          -- raised on password reset / switch-off: ends open sessions
  last_login timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.admin_users enable row level security;
revoke all on public.admin_users from anon, authenticated;
