create table if not exists public.whatsapp_link_challenges (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  code_hash text not null unique,
  expires_at timestamptz not null,
  attempts integer not null default 0 check (attempts between 0 and 5),
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists whatsapp_link_challenges_user_created_idx
  on public.whatsapp_link_challenges(user_id, created_at desc);
create table if not exists public.farmer_whatsapp_connections (
  user_id uuid primary key references auth.users(id) on delete cascade,
  wa_id text not null unique check (wa_id ~ '^[0-9]{6,20}$'),
  connected_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.whatsapp_link_challenges enable row level security;
alter table public.farmer_whatsapp_connections enable row level security;
revoke all on public.whatsapp_link_challenges, public.farmer_whatsapp_connections from anon, authenticated;
grant all on public.whatsapp_link_challenges, public.farmer_whatsapp_connections to service_role;
comment on table public.whatsapp_link_challenges is 'Short-lived, hashed one-time WhatsApp account-link challenges. Service role only.';
comment on table public.farmer_whatsapp_connections is 'Verified WhatsApp sender-to-farmer account mapping. Service role only; does not imply proactive consent.';
