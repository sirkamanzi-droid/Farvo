-- Shared satellite observations are keyed by verified administrative area,
-- not duplicated for every farmer in the same sub-county.
create table if not exists public.administrative_satellite_observations (
  id uuid primary key default gen_random_uuid(),
  admin_unit_id text not null,
  admin_unit_name text not null,
  spatial_scope text not null check (spatial_scope in ('district','subcounty')),
  observation_date date not null,
  period_start date not null,
  period_end date not null,
  index_name text not null default 'NDVI' check (index_name in ('NDVI','EVI')),
  mean_value real not null check (mean_value between -1 and 1),
  standard_deviation real check (standard_deviation is null or standard_deviation >= 0),
  valid_pixel_percent numeric(5,2) not null check (valid_pixel_percent between 0 and 100),
  cloud_percent numeric(5,2) check (cloud_percent is null or cloud_percent between 0 and 100),
  sample_count integer not null check (sample_count >= 0),
  spatial_resolution_m integer not null check (spatial_resolution_m between 10 and 1000),
  source text not null default 'Copernicus Sentinel-2 L2A',
  source_product text,
  provider_metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint admin_satellite_period_valid check (period_start <= observation_date and observation_date <= period_end),
  unique (admin_unit_id, spatial_scope, observation_date, index_name)
);
create index if not exists admin_satellite_unit_date_idx
  on public.administrative_satellite_observations (admin_unit_id, spatial_scope, observation_date desc);

create table if not exists public.administrative_satellite_collection_state (
  admin_unit_id text not null,
  admin_unit_name text not null,
  spatial_scope text not null check (spatial_scope in ('district','subcounty')),
  last_checked_at timestamptz,
  last_success_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (admin_unit_id, spatial_scope)
);

alter table public.administrative_satellite_observations enable row level security;
alter table public.administrative_satellite_collection_state enable row level security;
drop policy if exists "Farmers read satellite evidence for their verified admin area" on public.administrative_satellite_observations;
create policy "Farmers read satellite evidence for their verified admin area"
  on public.administrative_satellite_observations for select to authenticated
  using (exists (
    select 1 from public.farms f
    where f.user_id = (select auth.uid())
      and f.location_verification_status = 'verified'
      and (
        (spatial_scope = 'subcounty' and f.subcounty_unit_id = admin_unit_id)
        or (spatial_scope = 'district' and f.district_unit_id = admin_unit_id)
      )
  ));

revoke all on public.administrative_satellite_observations, public.administrative_satellite_collection_state from public, anon, authenticated;
grant select on public.administrative_satellite_observations to authenticated;
grant select, insert, update, delete on public.administrative_satellite_observations to service_role;
grant all on public.administrative_satellite_collection_state to service_role;

comment on table public.administrative_satellite_observations is
  'Shared Copernicus vegetation summaries for verified Uganda administrative units. Not individual-farm measurements.';
comment on table public.administrative_satellite_collection_state is
  'Service-only polling state for bounded administrative-area satellite collection.';
drop table if exists public.farm_satellite_observations;
