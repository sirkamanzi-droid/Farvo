-- Allow each signed-in farmer to change only their own preferred language.
-- Farmer identity, cooperative membership and consent fields remain protected.

create or replace function private.update_my_farmer_language(p_preferred_language text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_language text := lower(trim(coalesce(p_preferred_language, '')));
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  if v_language not in ('en', 'lg', 'nyn', 'cgg', 'sw', 'ach', 'teo', 'other') then
    raise exception 'Unsupported preferred language' using errcode = '22023';
  end if;

  update public.profiles
     set preferred_language = v_language
   where id = v_user_id
     and cooperative_id is not null;

  if not found then
    raise exception 'Farmer profile not found' using errcode = 'P0002';
  end if;

  return v_language;
end;
$$;

revoke all on function private.update_my_farmer_language(text) from public, anon;
grant usage on schema private to authenticated;
grant execute on function private.update_my_farmer_language(text) to authenticated;

create or replace function public.update_my_farmer_language(p_preferred_language text)
returns text
language sql
security invoker
set search_path = ''
as $$
  select private.update_my_farmer_language($1);
$$;

revoke all on function public.update_my_farmer_language(text) from public, anon;
grant execute on function public.update_my_farmer_language(text) to authenticated;
