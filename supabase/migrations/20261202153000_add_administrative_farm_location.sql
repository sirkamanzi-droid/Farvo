-- Add authoritative administrative location identifiers for farmer-selected farm locations.
-- Existing GPS/manual/district records are preserved unchanged.

alter table public.farms
  add column if not exists district_unit_id text,
  add column if not exists subcounty_unit_id text,
  add column if not exists parish_unit_id text,
  add column if not exists village_unit_id text;

alter table public.farms
  drop constraint if exists farms_location_source_check;

alter table public.farms
  add constraint farms_location_source_check
  check (location_source = any (array[
    'phone_gps'::text,
    'manual_pin'::text,
    'legacy_district'::text,
    'administrative_area'::text
  ]));

comment on column public.farms.district_unit_id is 'Uganda administrative district ID from the attributed uganda-locale reference dataset.';
comment on column public.farms.subcounty_unit_id is 'Uganda administrative subcounty/town council/division ID from the attributed uganda-locale reference dataset.';
comment on column public.farms.parish_unit_id is 'Uganda administrative parish/ward ID when available from the selected village record.';
comment on column public.farms.village_unit_id is 'Reserved for a stable village identifier if the reference dataset provides one in future; currently village names are stored in farms.village.';
