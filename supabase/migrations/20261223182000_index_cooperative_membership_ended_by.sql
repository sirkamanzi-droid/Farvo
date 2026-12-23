-- Cover the optional actor reference used when a cooperative membership is ended.
create index if not exists cooperative_memberships_ended_by_idx
  on public.cooperative_memberships(ended_by)
  where ended_by is not null;
