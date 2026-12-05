create or replace function public.reserve_farmer_intelligence_delivery(
  p_user_id uuid,
  p_farm_id uuid,
  p_item_id uuid,
  p_channel text,
  p_urgent_approved boolean default false
)
returns table(allowed boolean, reason text, delivery_id uuid)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_profile public.profiles%rowtype;
  v_item public.agri_intelligence_items%rowtype;
  v_kind text := 'routine';
  v_id uuid;
  v_key text;
begin
  if p_channel not in ('in_app', 'push', 'whatsapp', 'sms') then
    return query select false, 'unsupported_channel'::text, null::uuid;
    return;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));

  select * into v_profile from public.profiles where id = p_user_id;
  if not found then
    return query select false, 'profile_not_found'::text, null::uuid;
    return;
  end if;
  if v_profile.proactive_contact_consent_at is null then
    return query select false, 'proactive_contact_consent_required'::text, null::uuid;
    return;
  end if;
  if v_profile.preferred_channel <> p_channel then
    return query select false, 'channel_not_preferred'::text, null::uuid;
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
  ) then
    return query select false, 'farm_not_owned_by_user'::text, null::uuid;
    return;
  end if;

  if p_urgent_approved then
    if v_item.category <> 'threat'
       or coalesce(v_item.metadata->>'urgent_approved', 'false') <> 'true' then
      return query select false, 'urgent_exception_requires_explicit_verified_approval'::text, null::uuid;
      return;
    end if;
    v_kind := 'urgent';
  else
    -- Include historical inbox notifications as well as new reservations so
    -- older delivery paths cannot bypass the rolling seven-day farmer limit.
    if exists (
      select 1
      from public.farmer_intelligence_delivery_log d
      where d.user_id = p_user_id
        and d.delivery_kind = 'routine'
        and d.status in ('reserved', 'sent')
        and d.reserved_at > now() - interval '7 days'
    ) or exists (
      select 1
      from public.farmer_notifications n
      where n.user_id = p_user_id
        and n.created_at > now() - interval '7 days'
    ) then
      return query select false, 'weekly_proactive_limit_reached'::text, null::uuid;
      return;
    end if;
  end if;

  v_key := p_user_id::text || ':' || p_farm_id::text || ':' || p_item_id::text || ':' || p_channel;
  insert into public.farmer_intelligence_delivery_log (
    user_id, farm_id, item_id, channel, delivery_kind, idempotency_key
  )
  values (p_user_id, p_farm_id, p_item_id, p_channel, v_kind, v_key)
  on conflict do nothing
  returning id into v_id;

  if v_id is null then
    return query select false, 'already_reserved_or_delivered'::text, null::uuid;
    return;
  end if;

  return query select true, 'reserved'::text, v_id;
end;
$$;

revoke all on function public.reserve_farmer_intelligence_delivery(uuid, uuid, uuid, text, boolean)
  from public, anon, authenticated;
grant execute on function public.reserve_farmer_intelligence_delivery(uuid, uuid, uuid, text, boolean)
  to service_role;
