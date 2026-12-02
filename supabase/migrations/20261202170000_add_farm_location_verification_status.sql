-- Track whether a farmer-selected sub-county matches the administrative reference dataset.
-- Existing farm records remain marked legacy and retain their saved coordinates.

alter table public.farms
  add column if not exists location_verification_status text not null default 'legacy';

alter table public.farms
  drop constraint if exists farms_location_verification_status_check;

alter table public.farms
  add constraint farms_location_verification_status_check
  check (location_verification_status = any (array[
    'verified'::text,
    'location_unverified'::text,
    'legacy'::text
  ]));

update public.farms
set location_verification_status = 'verified'
where subcounty_unit_id is not null
  and location_verification_status = 'legacy';

comment on column public.farms.location_verification_status is
  'Whether the farmer-selected district/sub-county has been matched to the administrative reference dataset. Legacy preserves records created before this workflow.';
