-- Farmer Identity Data Architecture v1
-- Additive, backwards-compatible foundation. Existing farmer/farm rows are preserved.
-- Canonical records: profiles, cooperative_memberships, farmer_preferences,
-- farms, farm_locations, farm_crops, farm_livestock, farm_plots, farm_events.

begin;

-- 1) A farmer may have only one current cooperative membership.
create table if not exists public.cooperative_memberships (
  id uuid primary key default gen_random_uuid(),
  farmer_id uuid not null references public.profiles(id) on delete cascade,
  cooperative_id uuid not null references public.cooperatives(id) on delete restrict,
  status text not null default 'active' check (status in ('active','ended')),
  joined_at timestamptz not null default now(),
  ended_at timestamptz,
  membership_source text not null default 'profile_sync'
    check (membership_source in ('registration','profile_sync','migration','administrator')),
  change_reason text,
  ended_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint cooperative_memberships_status_dates_check
    check ((status = 'active' and ended_at is null) or (status = 'ended' and ended_at is not null))
);

create unique index if not exists cooperative_memberships_one_current_per_farmer
  on public.cooperative_memberships(farmer_id) where ended_at is null;
create index if not exists cooperative_memberships_farmer_history_idx
  on public.cooperative_memberships(farmer_id, joined_at desc);
create index if not exists cooperative_memberships_cooperative_current_idx
  on public.cooperative_memberships(cooperative_id, joined_at desc) where ended_at is null;

alter table public.cooperative_memberships enable row level security;
revoke all on public.cooperative_memberships from anon, authenticated;
grant select on public.cooperative_memberships to authenticated;
drop policy if exists "Farmers read their own cooperative membership history" on public.cooperative_memberships;
create policy "Farmers read their own cooperative membership history"
  on public.cooperative_memberships for select to authenticated
  using (farmer_id = (select auth.uid()));

-- 2) Preferences are separated from permanent identity; profiles remain a compatibility mirror.
create table if not exists public.farmer_preferences (
  farmer_id uuid primary key references public.profiles(id) on delete cascade,
  preferred_language text not null default 'en'
    check (preferred_language in ('en','lg','nyn','cgg','sw','ach','teo','other')),
  preferred_channel text not null default 'in_app'
    check (preferred_channel in ('in_app','whatsapp','none')),
  preferred_contact_time time,
  decision_style text
    check (decision_style is null or decision_style in ('alone','with_someone','unknown')),
  privacy_consent_at timestamptz,
  proactive_contact_consent_at timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.farmer_preferences enable row level security;
revoke all on public.farmer_preferences from anon, authenticated;
grant select on public.farmer_preferences to authenticated;
drop policy if exists "Farmers read their own preferences" on public.farmer_preferences;
create policy "Farmers read their own preferences"
  on public.farmer_preferences for select to authenticated
  using (farmer_id = (select auth.uid()));

-- 3) Farm location becomes a distinct farm-scoped record.
-- Existing farms location columns remain as compatibility fields and are mirrored by a trigger.
alter table public.farms
  add constraint farms_id_user_id_unique unique (id, user_id);

-- Farmer phone numbers are stored in E.164 form; allow multiple missing values but no duplicate verified numbers.
create unique index if not exists profiles_phone_number_unique_idx
  on public.profiles(phone_number) where phone_number is not null;

create table if not exists public.farm_locations (
  farm_id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  district_id text not null,
  district_name text not null,
  region text not null check (region in ('Central','Eastern','Northern','Western')),
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  location_accuracy_m double precision check (location_accuracy_m is null or location_accuracy_m >= 0),
  location_source text not null default 'legacy_district'
    check (location_source in ('phone_gps','manual_pin','legacy_district','administrative_area')),
  location_captured_at timestamptz,
  location_label text,
  subcounty text,
  parish text,
  village text,
  district_unit_id text,
  subcounty_unit_id text,
  parish_unit_id text,
  village_unit_id text,
  verification_status text not null default 'legacy'
    check (verification_status in ('verified','location_unverified','legacy')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint farm_locations_farm_owner_fk
    foreign key (farm_id, user_id) references public.farms(id, user_id) on delete cascade,
  constraint farm_locations_farm_owner_unique unique (farm_id, user_id)
);

create index if not exists farm_locations_user_id_idx on public.farm_locations(user_id);
create index if not exists farm_locations_district_unit_idx on public.farm_locations(district_unit_id);
create index if not exists farm_locations_subcounty_unit_idx on public.farm_locations(subcounty_unit_id);

alter table public.farm_locations enable row level security;
revoke all on public.farm_locations from anon, authenticated;
grant select on public.farm_locations to authenticated;
drop policy if exists "Farmers read locations of their own farms" on public.farm_locations;
create policy "Farmers read locations of their own farms"
  on public.farm_locations for select to authenticated
  using (user_id = (select auth.uid()));

-- 4) Enforce farm/user ownership as a database relationship, not only an application convention.
-- Nullable farm_id values remain valid for historical Kato/soil records with no selected farm.
do $$
declare
  target_table text;
  constraint_name text;
  target_tables text[] := array[
    'farm_crops','farm_livestock','farm_plots','farm_events',
    'crop_care_plans','farmer_event_inbox','farmer_intelligence_delivery_log',
    'farmer_notifications','kato_conversations','soil_assessments',
    'whatsapp_conversation_state'
  ];
begin
  foreach target_table in array target_tables loop
    constraint_name := target_table || '_farm_owner_fk';
    if not exists (
      select 1 from pg_constraint
      where conname = constraint_name
        and conrelid = format('public.%I', target_table)::regclass
    ) then
      execute format(
        'alter table public.%I add constraint %I foreign key (farm_id, user_id) references public.farms(id, user_id) on delete cascade not valid',
        target_table, constraint_name
      );
    end if;
    execute format('alter table public.%I validate constraint %I', target_table, constraint_name);
    execute format(
      'create index if not exists %I on public.%I (farm_id, user_id)',
      target_table || '_farm_owner_idx', target_table
    );
  end loop;
end $$;

-- 5) Keep compatibility fields synchronized while the app transitions to normalized tables.
create or replace function private.sync_farmer_identity_architecture()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  cooperative_changed boolean := false;
begin
  if tg_op = 'INSERT' then
    cooperative_changed := true;
  else
    cooperative_changed := old.cooperative_id is distinct from new.cooperative_id;
  end if;

  if cooperative_changed then
    update public.cooperative_memberships
      set status = 'ended',
          ended_at = coalesce(ended_at, now()),
          change_reason = coalesce(change_reason, 'cooperative_changed')
    where farmer_id = new.id
      and ended_at is null
      and cooperative_id is distinct from new.cooperative_id;

    if new.cooperative_id is not null and not exists (
      select 1 from public.cooperative_memberships
      where farmer_id = new.id and cooperative_id = new.cooperative_id and ended_at is null
    ) then
      insert into public.cooperative_memberships (
        farmer_id, cooperative_id, status, joined_at, membership_source, change_reason
      ) values (
        new.id, new.cooperative_id, 'active',
        case when tg_op = 'INSERT' then coalesce(new.created_at, now()) else now() end,
        case when tg_op = 'INSERT' then 'registration' else 'profile_sync' end,
        case when tg_op = 'INSERT' then 'initial_membership' else 'cooperative_changed' end
      );
    end if;
  end if;

  insert into public.farmer_preferences (
    farmer_id, preferred_language, preferred_channel, preferred_contact_time,
    decision_style, privacy_consent_at, proactive_contact_consent_at, updated_at
  ) values (
    new.id, coalesce(new.preferred_language, 'en'), coalesce(new.preferred_channel, 'in_app'),
    new.preferred_contact_time, new.decision_style, new.privacy_consent_at,
    new.proactive_contact_consent_at, now()
  )
  on conflict (farmer_id) do update set
    preferred_language = excluded.preferred_language,
    preferred_channel = excluded.preferred_channel,
    preferred_contact_time = excluded.preferred_contact_time,
    decision_style = excluded.decision_style,
    privacy_consent_at = excluded.privacy_consent_at,
    proactive_contact_consent_at = excluded.proactive_contact_consent_at,
    updated_at = now();

  return new;
end;
$$;

drop trigger if exists profiles_sync_farmer_identity_architecture on public.profiles;
create trigger profiles_sync_farmer_identity_architecture
  after insert or update of cooperative_id, preferred_language, preferred_channel,
    preferred_contact_time, decision_style, privacy_consent_at, proactive_contact_consent_at
  on public.profiles
  for each row execute function private.sync_farmer_identity_architecture();

-- Backfill current cooperative links and preferences without changing profile data.
insert into public.cooperative_memberships (
  farmer_id, cooperative_id, status, joined_at, membership_source, change_reason
)
select p.id, p.cooperative_id, 'active', coalesce(p.created_at, now()), 'migration', 'legacy_profile_link'
from public.profiles p
where p.cooperative_id is not null
  and not exists (
    select 1 from public.cooperative_memberships m
    where m.farmer_id = p.id and m.ended_at is null
  )
on conflict do nothing;

insert into public.farmer_preferences (
  farmer_id, preferred_language, preferred_channel, preferred_contact_time,
  decision_style, privacy_consent_at, proactive_contact_consent_at
)
select p.id, coalesce(p.preferred_language,'en'), coalesce(p.preferred_channel,'in_app'),
  p.preferred_contact_time, p.decision_style, p.privacy_consent_at, p.proactive_contact_consent_at
from public.profiles p
on conflict (farmer_id) do nothing;

create or replace function private.sync_farm_location_architecture()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.farm_locations (
    farm_id, user_id, district_id, district_name, region, latitude, longitude,
    location_accuracy_m, location_source, location_captured_at, location_label,
    subcounty, parish, village, district_unit_id, subcounty_unit_id,
    parish_unit_id, village_unit_id, verification_status, updated_at
  ) values (
    new.id, new.user_id, new.district_id, new.district_name, new.region,
    new.latitude, new.longitude, new.location_accuracy_m, new.location_source,
    new.location_captured_at, new.location_label, new.subcounty, new.parish,
    new.village, new.district_unit_id, new.subcounty_unit_id, new.parish_unit_id,
    new.village_unit_id, new.location_verification_status, now()
  )
  on conflict (farm_id) do update set
    user_id = excluded.user_id,
    district_id = excluded.district_id,
    district_name = excluded.district_name,
    region = excluded.region,
    latitude = excluded.latitude,
    longitude = excluded.longitude,
    location_accuracy_m = excluded.location_accuracy_m,
    location_source = excluded.location_source,
    location_captured_at = excluded.location_captured_at,
    location_label = excluded.location_label,
    subcounty = excluded.subcounty,
    parish = excluded.parish,
    village = excluded.village,
    district_unit_id = excluded.district_unit_id,
    subcounty_unit_id = excluded.subcounty_unit_id,
    parish_unit_id = excluded.parish_unit_id,
    village_unit_id = excluded.village_unit_id,
    verification_status = excluded.verification_status,
    updated_at = now();
  return new;
end;
$$;

drop trigger if exists farms_sync_farm_location_architecture on public.farms;
create trigger farms_sync_farm_location_architecture
  after insert or update of user_id, district_id, district_name, region, latitude, longitude,
    location_accuracy_m, location_source, location_captured_at, location_label,
    subcounty, parish, village, district_unit_id, subcounty_unit_id,
    parish_unit_id, village_unit_id, location_verification_status
  on public.farms
  for each row execute function private.sync_farm_location_architecture();

insert into public.farm_locations (
  farm_id, user_id, district_id, district_name, region, latitude, longitude,
  location_accuracy_m, location_source, location_captured_at, location_label,
  subcounty, parish, village, district_unit_id, subcounty_unit_id,
  parish_unit_id, village_unit_id, verification_status
)
select id, user_id, district_id, district_name, region, latitude, longitude,
  location_accuracy_m, location_source, location_captured_at, location_label,
  subcounty, parish, village, district_unit_id, subcounty_unit_id,
  parish_unit_id, village_unit_id, location_verification_status
from public.farms
on conflict (farm_id) do update set
  user_id = excluded.user_id,
  district_id = excluded.district_id,
  district_name = excluded.district_name,
  region = excluded.region,
  latitude = excluded.latitude,
  longitude = excluded.longitude,
  location_accuracy_m = excluded.location_accuracy_m,
  location_source = excluded.location_source,
  location_captured_at = excluded.location_captured_at,
  location_label = excluded.location_label,
  subcounty = excluded.subcounty,
  parish = excluded.parish,
  village = excluded.village,
  district_unit_id = excluded.district_unit_id,
  subcounty_unit_id = excluded.subcounty_unit_id,
  parish_unit_id = excluded.parish_unit_id,
  village_unit_id = excluded.village_unit_id,
  verification_status = excluded.verification_status,
  updated_at = now();

-- 6) Read identity preferences from the normalized table, while retaining existing RPC signatures.
create or replace function private.get_my_farmer_identity()
returns table(
  full_name text, cooperative_name text, farmer_code text, phone_number text,
  preferred_language text, preferred_channel text, preferred_contact_time text,
  decision_style text, proactive_contact_consent boolean,
  identity_version integer, identity_confirmed_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select p.full_name, c.name, p.farmer_code, p.phone_number,
    pref.preferred_language, pref.preferred_channel, pref.preferred_contact_time::text,
    pref.decision_style, (pref.proactive_contact_consent_at is not null),
    p.identity_version, p.identity_confirmed_at
  from public.profiles p
  join public.cooperative_memberships m
    on m.farmer_id = p.id and m.ended_at is null
  join public.cooperatives c on c.id = m.cooperative_id
  join public.farmer_preferences pref on pref.farmer_id = p.id
  where p.id = (select auth.uid())
  order by m.joined_at desc
  limit 1;
$$;

create or replace function private.get_my_farmer_account()
returns table(
  full_name text, cooperative_name text, farmer_code text, phone_number text,
  preferred_language text, preferred_channel text, preferred_contact_time time,
  privacy_consent_at timestamptz, proactive_contact_consent_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select p.full_name, c.name, p.farmer_code, p.phone_number,
    pref.preferred_language, pref.preferred_channel, pref.preferred_contact_time,
    pref.privacy_consent_at, pref.proactive_contact_consent_at
  from public.profiles p
  join public.cooperative_memberships m
    on m.farmer_id = p.id and m.ended_at is null
  join public.cooperatives c on c.id = m.cooperative_id
  join public.farmer_preferences pref on pref.farmer_id = p.id
  where p.id = (select auth.uid())
  order by m.joined_at desc
  limit 1;
$$;

create or replace function private.get_my_cooperative_membership_history()
returns table(
  cooperative_name text, status text, joined_at timestamptz,
  ended_at timestamptz, change_reason text
)
language sql
stable
security definer
set search_path = ''
as $$
  select c.name, m.status, m.joined_at, m.ended_at, m.change_reason
  from public.cooperative_memberships m
  join public.cooperatives c on c.id = m.cooperative_id
  where m.farmer_id = (select auth.uid())
  order by m.joined_at desc;
$$;

create or replace function public.get_my_cooperative_membership_history()
returns table(
  cooperative_name text, status text, joined_at timestamptz,
  ended_at timestamptz, change_reason text
)
language sql
stable
set search_path = ''
as $$
  select * from private.get_my_cooperative_membership_history();
$$;

revoke all on function public.get_my_cooperative_membership_history() from public, anon;
grant execute on function public.get_my_cooperative_membership_history() to authenticated;