alter table public.administrative_satellite_observations
  alter column source set default 'Microsoft Planetary Computer Sentinel-2 L2A';

comment on table public.administrative_satellite_observations is
  'Shared Microsoft Planetary Computer Sentinel-2 vegetation summaries for verified Uganda administrative units. Not individual-farm measurements.';
