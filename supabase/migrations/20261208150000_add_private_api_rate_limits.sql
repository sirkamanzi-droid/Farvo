-- Store only one-way hashed rate-limit identities. All access is service-role only.
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to service_role;

create table if not exists private.api_rate_limit_buckets (
  bucket_key text primary key check (bucket_key ~ '^[0-9a-f]{64}$'),
  window_started_at timestamptz not null,
  request_count integer not null check (request_count >= 0),
  updated_at timestamptz not null default now()
);
alter table private.api_rate_limit_buckets enable row level security;
revoke all on table private.api_rate_limit_buckets from public, anon, authenticated;
grant select, insert, update, delete on table private.api_rate_limit_buckets to service_role;

create or replace function private.consume_api_rate_limit(
  p_bucket_key text,
  p_limit integer,
  p_window_seconds integer
)
returns table (allowed boolean, remaining integer, reset_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_row private.api_rate_limit_buckets%rowtype;
begin
  if p_bucket_key is null or p_bucket_key !~ '^[0-9a-f]{64}$'
     or p_limit is null or p_limit < 1 or p_limit > 1000
     or p_window_seconds is null or p_window_seconds < 1 or p_window_seconds > 86400 then
    raise exception 'Invalid API rate limit parameters' using errcode = '22023';
  end if;

  insert into private.api_rate_limit_buckets as current_bucket
    (bucket_key, window_started_at, request_count, updated_at)
  values (p_bucket_key, v_now, 1, v_now)
  on conflict (bucket_key) do update
    set window_started_at = case
          when current_bucket.window_started_at + (p_window_seconds * interval '1 second') <= v_now
          then v_now else current_bucket.window_started_at end,
        request_count = case
          when current_bucket.window_started_at + (p_window_seconds * interval '1 second') <= v_now
          then 1 else current_bucket.request_count + 1 end,
        updated_at = v_now
  returning * into v_row;

  return query
    select v_row.request_count <= p_limit,
           greatest(0, p_limit - v_row.request_count),
           v_row.window_started_at + (p_window_seconds * interval '1 second');
end;
$$;
revoke all on function private.consume_api_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function private.consume_api_rate_limit(text, integer, integer) to service_role;

-- Expose only a service-role-only RPC wrapper; farmer JWTs cannot invoke it.
create or replace function public.consume_api_rate_limit(
  p_bucket_key text,
  p_limit integer,
  p_window_seconds integer
)
returns table (allowed boolean, remaining integer, reset_at timestamptz)
language sql
security invoker
set search_path = ''
as $$
  select * from private.consume_api_rate_limit($1, $2, $3);
$$;
revoke all on function public.consume_api_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.consume_api_rate_limit(text, integer, integer) to service_role;
