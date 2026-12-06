-- WhatsApp proactive alerts require a separate, explicit farmer opt-in.
alter table public.farmer_whatsapp_connections
  add column if not exists whatsapp_proactive_consent_at timestamptz,
  add column if not exists whatsapp_opted_out_at timestamptz;

create table if not exists public.farmer_whatsapp_consent_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  previous_consent_at timestamptz,
  new_consent_at timestamptz,
  source text not null default 'account_settings',
  changed_at timestamptz not null default now()
);
alter table public.farmer_whatsapp_consent_events enable row level security;
revoke all on public.farmer_whatsapp_consent_events from anon, authenticated;
grant all on public.farmer_whatsapp_consent_events to service_role;

alter table public.whatsapp_outbound_messages
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists delivery_log_id uuid references public.farmer_intelligence_delivery_log(id) on delete set null,
  add column if not exists template_name text,
  add column if not exists template_language text,
  add column if not exists template_parameters jsonb not null default '[]'::jsonb,
  add column if not exists metadata jsonb not null default '{}'::jsonb,
  add column if not exists provider_status text,
  add column if not exists provider_status_at timestamptz,
  add column if not exists provider_error jsonb;

alter table public.whatsapp_outbound_messages
  drop constraint if exists whatsapp_outbound_messages_status_check;
alter table public.whatsapp_outbound_messages
  add constraint whatsapp_outbound_messages_status_check
  check (status in ('pending', 'sending', 'sent', 'failed', 'cancelled'));

create index if not exists whatsapp_outbound_messages_pending_idx
  on public.whatsapp_outbound_messages(created_at)
  where status = 'pending';

create or replace function private.reserve_farmer_whatsapp_delivery(
  p_user_id uuid,
  p_farm_id uuid,
  p_item_id uuid,
  p_urgent_approved boolean default false
)
returns table(allowed boolean, reason text, delivery_id uuid)
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_item public.agri_intelligence_items%rowtype;
  v_id uuid;
  v_key text;
begin
  -- Use the same per-farmer advisory lock as the existing cross-channel
  -- reservation function so in-app and WhatsApp cannot race past the cap.
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));

  if not exists (
    select 1 from public.farmer_whatsapp_connections c
    where c.user_id = p_user_id
      and c.wa_id is not null
      and c.whatsapp_proactive_consent_at is not null
      and c.whatsapp_opted_out_at is null
  ) then
    return query select false, 'whatsapp_consent_required'::text, null::uuid;
    return;
  end if;

  select * into v_item
  from public.agri_intelligence_items
  where id = p_item_id
    and is_published = true
    and verification_status = 'verified'
    and (expires_at is null or expires_at > now());
  if not found then
    return query select false, 'item_not_verified_published_or_current'::text, null::uuid;
    return;
  end if;

  if not exists (
    select 1 from public.farms f
    where f.id = p_farm_id and f.user_id = p_user_id
      and f.location_verification_status = 'verified'
  ) then
    return query select false, 'farm_not_owned_or_location_unverified'::text, null::uuid;
    return;
  end if;

  if p_urgent_approved then
    if v_item.category <> 'threat'
       or coalesce(v_item.metadata->>'urgent_approved', 'false') <> 'true' then
      return query select false, 'urgent_exception_requires_explicit_verified_approval'::text, null::uuid;
      return;
    end if;
  else
    if exists (
      select 1 from public.farmer_intelligence_delivery_log d
      where d.user_id = p_user_id
        and d.delivery_kind = 'routine'
        and d.status in ('reserved', 'sent')
        and d.reserved_at > now() - interval '7 days'
    ) or exists (
      select 1 from public.farmer_notifications n
      where n.user_id = p_user_id
        and n.created_at > now() - interval '7 days'
    ) then
      return query select false, 'weekly_proactive_limit_reached'::text, null::uuid;
      return;
    end if;
  end if;

  v_key := p_user_id::text || ':' || p_farm_id::text || ':' || p_item_id::text || ':whatsapp';
  insert into public.farmer_intelligence_delivery_log (
    user_id, farm_id, item_id, channel, delivery_kind, idempotency_key
  )
  values (
    p_user_id, p_farm_id, p_item_id, 'whatsapp',
    case when p_urgent_approved then 'urgent' else 'routine' end,
    v_key
  )
  on conflict do nothing
  returning id into v_id;

  if v_id is null then
    return query select false, 'already_reserved_or_delivered'::text, null::uuid;
    return;
  end if;

  return query select true, 'reserved'::text, v_id;
end;
$$;

revoke all on function private.reserve_farmer_whatsapp_delivery(uuid, uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function private.reserve_farmer_whatsapp_delivery(uuid, uuid, uuid, boolean) to service_role;

create or replace function public.reserve_farmer_whatsapp_delivery(
  p_user_id uuid,
  p_farm_id uuid,
  p_item_id uuid,
  p_urgent_approved boolean default false
)
returns table(allowed boolean, reason text, delivery_id uuid)
language sql
security invoker
set search_path = pg_catalog
as $$
  select * from private.reserve_farmer_whatsapp_delivery(
    p_user_id, p_farm_id, p_item_id, p_urgent_approved
  );
$$;

revoke all on function public.reserve_farmer_whatsapp_delivery(uuid, uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.reserve_farmer_whatsapp_delivery(uuid, uuid, uuid, boolean) to service_role;
