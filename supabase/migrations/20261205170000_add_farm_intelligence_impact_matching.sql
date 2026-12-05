create table if not exists public.farm_intelligence_matches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  farm_id uuid not null references public.farms(id) on delete cascade,
  item_id uuid not null references public.agri_intelligence_items(id) on delete cascade,
  geographic_match_type text not null check (geographic_match_type in ('district', 'national_crop')),
  matched_crops text[] not null default '{}',
  match_score numeric(5,4) not null check (match_score >= 0 and match_score <= 1),
  match_reason text not null,
  status text not null default 'active' check (status in ('active', 'withdrawn')),
  matched_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (farm_id, item_id)
);

create index if not exists farm_intelligence_matches_user_status_idx
  on public.farm_intelligence_matches (user_id, status, matched_at desc);
create index if not exists farm_intelligence_matches_item_idx
  on public.farm_intelligence_matches (item_id, status);

alter table public.farm_intelligence_matches enable row level security;
revoke all on public.farm_intelligence_matches from anon, authenticated;
grant select, insert, update on public.farm_intelligence_matches to service_role;

create or replace function public.refresh_farm_intelligence_matches(p_item_id uuid default null)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_changed integer := 0;
  v_inserted integer := 0;
begin
  -- Withdraw matches if an item is no longer eligible for farmer relevance.
  update public.farm_intelligence_matches m
  set status = 'withdrawn', updated_at = now()
  where m.status = 'active'
    and (p_item_id is null or m.item_id = p_item_id)
    and not exists (
      select 1
      from public.agri_intelligence_items i
      where i.id = m.item_id
        and i.is_published = true
        and i.verification_status = 'verified'
        and (i.expires_at is null or i.expires_at > now())
        and upper(coalesce(i.country_code, '')) = 'UG'
        and coalesce(i.geography_scope, '') <> 'global'
    );

  get diagnostics v_changed = row_count;

  -- Only Uganda-specific, verified, published intelligence can match a Ugandan farm.
  -- District matches use farmer-entered administrative location, never GPS coordinates.
  -- National items require an explicit crop overlap; regional/global items are not
  -- broadcast to Ugandan farms merely because they mention East Africa or Uganda.
  with eligible_items as (
    select i.*
    from public.agri_intelligence_items i
    where i.is_published = true
      and i.verification_status = 'verified'
      and (i.expires_at is null or i.expires_at > now())
      and upper(coalesce(i.country_code, '')) = 'UG'
      and coalesce(i.geography_scope, '') <> 'global'
      and (p_item_id is null or i.id = p_item_id)
  ),
  farm_crop_sets as (
    select
      f.id as farm_id,
      f.user_id,
      f.district_name,
      coalesce(
        array_agg(distinct lower(trim(fc.crop_name))) filter (where fc.crop_name is not null and trim(fc.crop_name) <> ''),
        case when f.crop is not null and trim(f.crop) <> '' then array[lower(trim(f.crop))] else '{}'::text[] end
      ) as crops
    from public.farms f
    left join public.farm_crops fc
      on fc.farm_id = f.id
     and fc.user_id = f.user_id
     and coalesce(fc.is_active, true) = true
    group by f.id, f.user_id, f.district_name, f.crop
  ),
  candidates as (
    select
      f.user_id,
      f.farm_id,
      i.id as item_id,
      case
        when i.district is not null
         and lower(trim(i.district)) = lower(trim(f.district_name))
          then 'district'
        else 'national_crop'
      end as geographic_match_type,
      coalesce((
        select array_agg(distinct crop_name)
        from unnest(f.crops) as farm_crop(crop_name)
        where exists (
          select 1
          from unnest(coalesce(i.affected_crops, '{}'::text[])) as item_crop(crop_name)
          where lower(trim(item_crop.crop_name)) = farm_crop.crop_name
        )
      ), '{}'::text[]) as matched_crops,
      case
        when i.district is not null
         and lower(trim(i.district)) = lower(trim(f.district_name))
         then least(1::numeric, 0.78 + (coalesce(i.confidence, 0.5) * 0.22))
        else least(1::numeric, 0.55 + (coalesce(i.confidence, 0.5) * 0.10) + 0.35)
      end as match_score,
      case
        when i.district is not null
         and lower(trim(i.district)) = lower(trim(f.district_name))
         and cardinality(coalesce(i.affected_crops, '{}'::text[])) > 0
          then 'Verified Uganda intelligence names this farm district and overlaps with the farm crop profile.'
        when i.district is not null
         and lower(trim(i.district)) = lower(trim(f.district_name))
          then 'Verified Uganda intelligence names this farm district. No crop-specific claim was supplied.'
        else 'Verified Uganda-wide intelligence explicitly affects one or more crops recorded on this farm.'
      end as match_reason
    from farm_crop_sets f
    cross join eligible_items i
    where
      (
        i.district is not null
        and f.district_name is not null
        and lower(trim(i.district)) = lower(trim(f.district_name))
        and (
          cardinality(coalesce(i.affected_crops, '{}'::text[])) = 0
          or exists (
            select 1
            from unnest(f.crops) as farm_crop(crop_name)
            join unnest(coalesce(i.affected_crops, '{}'::text[])) as item_crop(crop_name)
              on lower(trim(item_crop.crop_name)) = farm_crop.crop_name
          )
        )
      )
      or (
        coalesce(i.geography_scope, '') = 'national'
        and i.district is null
        and cardinality(coalesce(i.affected_crops, '{}'::text[])) > 0
        and exists (
          select 1
          from unnest(f.crops) crop_name
          join unnest(coalesce(i.affected_crops, '{}'::text[])) affected_crop
            on lower(trim(affected_crop)) = crop_name
        )
      )
  ),
  upserted as (
    insert into public.farm_intelligence_matches (
      user_id, farm_id, item_id, geographic_match_type, matched_crops,
      match_score, match_reason, status, matched_at, updated_at
    )
    select
      c.user_id, c.farm_id, c.item_id, c.geographic_match_type, c.matched_crops,
      c.match_score, c.match_reason, 'active', now(), now()
    from candidates c
    on conflict (farm_id, item_id) do update
      set user_id = excluded.user_id,
          geographic_match_type = excluded.geographic_match_type,
          matched_crops = excluded.matched_crops,
          match_score = excluded.match_score,
          match_reason = excluded.match_reason,
          status = 'active',
          updated_at = now()
    returning 1
  )
  select count(*) into v_inserted from upserted;

  return v_changed + v_inserted;
end;
$$;

revoke all on function public.refresh_farm_intelligence_matches(uuid) from public, anon, authenticated;
grant execute on function public.refresh_farm_intelligence_matches(uuid) to service_role;
