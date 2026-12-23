-- Keep the farm challenge constraint aligned with the farmer-facing registration choices.
-- Historical values remain accepted; no existing farm data is rewritten.
alter table public.farms
  drop constraint if exists farms_biggest_challenge_check;

alter table public.farms
  add constraint farms_biggest_challenge_check
  check (
    biggest_challenge is null
    or biggest_challenge = any (array[
      'pests','weather','money','market','labour','other','unknown',
      'pests_diseases','rainfall_water','soil_fertility','weeds',
      'markets_prices','inputs','post_harvest'
    ]::text[])
  );
