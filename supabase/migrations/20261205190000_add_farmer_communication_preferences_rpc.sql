-- Give farmers a narrow, auditable way to manage proactive intelligence contact.
-- Direct profile UPDATE remains unavailable to authenticated clients.

create table if not exists public.farmer_communication_preference_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  previous_consent_at timestamptz,
  new_consent_at timestamptz,
  previous_channel text not null,
  new_channel text not null,
  previous_contact_time time,
  new_contact_time time,
  changed_at timestamptz not null default now(),
  source text not null default 'account_settings'
    check (source = 'account_settings')
);

alter table public.farmer_communication_preference_events enable row level security;
revoke all on public.farmer_communication_preference_events from public, anon, authenticated;
grant select, insert on public.farmer_communication_preference_events to service_role;

create or replace function public.update_my_farmer_communication_preferences(
  p_enabled boolean,
  p_preferred_contact_time time without time zone default null
)
returns table (
  proactive_contact_consent_at timestamptz,
  preferred_channel text,
  preferred_contact_time time without time zone
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_old_consent timestamptz;
  v_old_channel text;
  v_old_time time without time zone;
  v_new_consent timestamptz;
  v_new_channel text;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  select p.proactive_contact_consent_at, p.preferred_channel, p.preferred_contact_time
    into v_old_consent, v_old_channel, v_old_time
  from public.profiles p
  where p.id = v_user_id
  for update;

  if not found then
    raise exception 'Farmer profile not found' using errcode = 'P0002';
  end if;

  v_new_consent := case
    when p_enabled then coalesce(v_old_consent, now())
    else null
  end;
  v_new_channel := case when p_enabled then 'in_app' else 'none' end;

  update public.profiles
  set proactive_contact_consent_at = v_new_consent,
      preferred_channel = v_new_channel,
      preferred_contact_time = p_preferred_contact_time
  where id = v_user_id;

  if v_old_consent is distinct from v_new_consent
     or v_old_channel is distinct from v_new_channel
     or v_old_time is distinct from p_preferred_contact_time then
    insert into public.farmer_communication_preference_events (
      user_id, previous_consent_at, new_consent_at,
      previous_channel, new_channel, previous_contact_time, new_contact_time
    ) values (
      v_user_id, v_old_consent, v_new_consent,
      coalesce(v_old_channel, 'none'), v_new_channel, v_old_time, p_preferred_contact_time
    );
  end if;

  return query
  select p.proactive_contact_consent_at, p.preferred_channel, p.preferred_contact_time
  from public.profiles p
  where p.id = v_user_id;
end;
$$;

revoke all on function public.update_my_farmer_communication_preferences(boolean, time without time zone)
  from public, anon;
grant execute on function public.update_my_farmer_communication_preferences(boolean, time without time zone)
  to authenticated;
