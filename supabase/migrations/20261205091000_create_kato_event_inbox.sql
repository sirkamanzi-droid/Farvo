create table if not exists public.farmer_event_inbox (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null unique references public.farm_events(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  farm_id uuid not null references public.farms(id) on delete cascade,
  read_at timestamptz,
  response text check (response is null or char_length(response) between 1 and 2000),
  responded_at timestamptz,
  created_at timestamptz not null default now(),
  constraint farmer_event_inbox_response_pair check (
    (response is null and responded_at is null) or
    (response is not null and responded_at is not null)
  )
);

create index if not exists farmer_event_inbox_user_created_idx
  on public.farmer_event_inbox (user_id, created_at desc);
create index if not exists farmer_event_inbox_unread_idx
  on public.farmer_event_inbox (user_id, created_at desc)
  where read_at is null;

alter table public.farmer_event_inbox enable row level security;
revoke all on public.farmer_event_inbox from public, anon;
grant select on public.farmer_event_inbox to authenticated;
grant update (read_at, response, responded_at) on public.farmer_event_inbox to authenticated;
grant all on public.farmer_event_inbox to service_role;

create policy "Farmers read their own Kato inbox entries"
  on public.farmer_event_inbox for select to authenticated
  using (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.farms f
      where f.id = farmer_event_inbox.farm_id
        and f.user_id = (select auth.uid())
    )
  );

create policy "Farmers respond to their own Kato inbox entries"
  on public.farmer_event_inbox for update to authenticated
  using (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.farms f
      where f.id = farmer_event_inbox.farm_id
        and f.user_id = (select auth.uid())
    )
  )
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.farms f
      where f.id = farmer_event_inbox.farm_id
        and f.user_id = (select auth.uid())
    )
  );

create or replace function public.create_farmer_event_inbox_entry()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.source = 'system' and (
    (new.event_type = 'weather_action' and new.source_record_type = 'weekly_weather_briefing')
    or (new.event_type = 'follow_up' and new.source_record_type = 'crop_care_plans')
  ) then
    insert into public.farmer_event_inbox (event_id, user_id, farm_id)
    values (new.id, new.user_id, new.farm_id)
    on conflict (event_id) do nothing;
  end if;
  return new;
end;
$$;

revoke all on function public.create_farmer_event_inbox_entry() from public, anon, authenticated;

drop trigger if exists farmer_event_inbox_after_event_insert on public.farm_events;
create trigger farmer_event_inbox_after_event_insert
after insert on public.farm_events
for each row execute function public.create_farmer_event_inbox_entry();

insert into public.farmer_event_inbox (event_id, user_id, farm_id)
select e.id, e.user_id, e.farm_id
from public.farm_events e
where e.source = 'system'
  and (
    (e.event_type = 'weather_action' and e.source_record_type = 'weekly_weather_briefing')
    or (e.event_type = 'follow_up' and e.source_record_type = 'crop_care_plans')
  )
on conflict (event_id) do nothing;
