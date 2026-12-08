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
