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


-- Consume a linking challenge and bind the sender in one transaction.
-- The privileged implementation stays outside the exposed API schema.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to service_role;

create or replace function private.consume_whatsapp_link_challenge(p_code_hash text, p_wa_id text)
returns text
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_challenge record;
begin
  if p_code_hash is null or p_code_hash !~ '^[a-f0-9]{64}$'
     or p_wa_id is null or p_wa_id !~ '^[0-9]{6,20}$' then
    return 'invalid';
  end if;

  select id, user_id
    into v_challenge
    from public.whatsapp_link_challenges
   where code_hash = p_code_hash
     and consumed_at is null
     and expires_at > now()
     and attempts < 5
   for update;

  if not found then
    return 'invalid';
  end if;

  update public.whatsapp_link_challenges
     set consumed_at = now()
   where id = v_challenge.id
     and consumed_at is null;

  begin
    insert into public.farmer_whatsapp_connections (user_id, wa_id, updated_at)
    values (v_challenge.user_id, p_wa_id, now())
    on conflict (user_id) do update
      set wa_id = excluded.wa_id, updated_at = now();
  exception when unique_violation then
    return 'number_already_linked';
  end;

  return 'linked';
end;
$$;

revoke all on function private.consume_whatsapp_link_challenge(text, text) from public, anon, authenticated;
grant execute on function private.consume_whatsapp_link_challenge(text, text) to service_role;

create or replace function public.consume_whatsapp_link_challenge(p_code_hash text, p_wa_id text)
returns text
language sql
security invoker
set search_path = pg_catalog
as $$
  select private.consume_whatsapp_link_challenge(p_code_hash, p_wa_id);
$$;

revoke all on function public.consume_whatsapp_link_challenge(text, text) from public, anon, authenticated;
grant execute on function public.consume_whatsapp_link_challenge(text, text) to service_role;
