-- TiTiler summaries are capped at a maximum raster dimension, so the
-- effective sampling resolution varies by administrative polygon size.
-- Keep it unknown rather than incorrectly reporting the source band's 10m
-- native pixel size as the resolution of the administrative summary.
alter table public.administrative_satellite_observations
  alter column spatial_resolution_m drop not null;

alter table public.administrative_satellite_observations
  drop constraint if exists administrative_satellite_observations_spatial_resolution_m_check;

alter table public.administrative_satellite_observations
  add constraint administrative_satellite_observations_spatial_resolution_m_check
  check (spatial_resolution_m is null or spatial_resolution_m between 10 and 1000);
