-- Farm-level satellite evidence without plot boundaries or GPS mapping.
-- Observations describe a verified administrative-area sample, never a specific field.
create table if not exists public.farm_satellite_observations (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references public.farms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  observation_date date not null,
  period_start date not null,
  period_end date not null,
  index_name text not null default 'NDVI' check (index_name in ('NDVI','EVI')),
  mean_value real not null check (mean_value between -1 and 1),
  standard_deviation real check (standard_deviation is null or standard_deviation >= 0),
  valid_pixel_percent numeric(5,2) not null check (valid_pixel_percent between 0 and 100),
  cloud_percent numeric(5,2) check (cloud_percent is null or cloud_percent between 0 and 100),
  sample_count integer not null check (sample_count >= 0),
  spatial_scope text not null check (spatial_scope in ('district','subcounty')),
  spatial_resolution_m integer not null,
  source text not null default 'Copernicus Sentinel-2 L2A',
  source_product text,
  provider_metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint farm_satellite_observation_period_valid check (period_start <= observation_date and observation_date <= period_end),
  constraint farm_satellite_observation_resolution_valid check (spatial_resolution_m between 10 and 1000),
  unique (farm_id, observation_date, index_name, spatial_scope)
);

create index if not exists farm_satellite_observations_farm_date_idx
  on public.farm_satellite_observations (farm_id, observation_date desc);
create index if not exists farm_satellite_observations_user_idx
  on public.farm_satellite_observations (user_id, farm_id);

alter table public.farm_satellite_observations enable row level security;
drop policy if exists "Farmers can read their own satellite observations" on public.farm_satellite_observations;
create policy "Farmers can read their own satellite observations"
  on public.farm_satellite_observations for select to authenticated
  using ((select auth.uid()) = user_id and exists (
    select 1 from public.farms f where f.id = farm_id and f.user_id = (select auth.uid())
  ));

revoke all on public.farm_satellite_observations from public, anon, authenticated;
grant select on public.farm_satellite_observations to authenticated;
grant select, insert, update, delete on public.farm_satellite_observations to service_role;

comment on table public.farm_satellite_observations is
  'Satellite vegetation-index summaries for a farm selected administrative area. Not field-level measurements; V1 has no plot boundaries.';
comment on column public.farm_satellite_observations.spatial_scope is
  'Administrative sampling scope. Subcounty or district context must never be represented as a measurement of the individual farm.';
