-- Run in the SQL editor of a NEW Supabase project used only by this site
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
  details jsonb not null default '{}'::jsonb,   -- purpose / role / message / history; details.secure = encrypted PAN / account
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

-- Uploaded documents. The server encrypts every file (AES-256-GCM) before upload;
-- this table only remembers which ones exist. One row per document slot of a lead.
create table if not exists public.lead_files (
  lead_id uuid not null references public.leads (id) on delete cascade,
  doc_key text not null check (doc_key in ('pan_card', 'aadhaar_front', 'aadhaar_back',
    'job_pan', 'job_aadhaar_front', 'job_aadhaar_back', 'job_selfie', 'job_education', 'job_resume')),
  mime text not null,
  size integer not null check (size > 0 and size <= 4194304),
  created_at timestamptz not null default now(),
  primary key (lead_id, doc_key)           -- also the index for "files of this lead"
);
alter table public.lead_files enable row level security;
revoke all on public.lead_files from anon, authenticated;

-- PRIVATE storage bucket: no public URL and no storage policy, so only the server can read or write.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('lead-files', 'lead-files', false, 4300000, array['application/octet-stream'])
on conflict (id) do update
  set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- The server role gets what the API uses (needed where new tables are not granted automatically).
grant usage on schema public to service_role;
grant select, insert, update, delete on public.leads to service_role;
grant select, insert, update on public.settings to service_role;
grant select, insert, update on public.admin_users to service_role;
grant select, insert on public.lead_files to service_role;

-- Login lock: count one try atomically and return { n, since }. Same rule as nextTry() in server/api.js.
create or replace function public.count_login_try(p_key text, p_max integer, p_seconds integer)
returns jsonb
language sql
set search_path = ''
as $$
  insert into public.settings as s (key, value, updated_at)
  values (p_key, jsonb_build_object('n', 1, 'since', extract(epoch from now())), now())
  on conflict (key) do update set
    value = case
      when coalesce((s.value->>'since')::numeric, 0) <= extract(epoch from now()) - p_seconds then excluded.value
      else jsonb_build_object(
        'n', (s.value->>'n')::integer + 1,
        'since', case when (s.value->>'n')::integer + 1 = p_max then extract(epoch from now()) else (s.value->>'since')::numeric end)
    end,
    updated_at = now()
  returning s.value;
$$;
revoke execute on function public.count_login_try(text, integer, integer) from public, anon, authenticated;
grant execute on function public.count_login_try(text, integer, integer) to service_role;
