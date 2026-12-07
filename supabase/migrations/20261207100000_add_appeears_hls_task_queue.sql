create table if not exists public.administrative_satellite_appeears_tasks (
  admin_unit_id text not null,
  spatial_scope text not null check (spatial_scope in ('district', 'subcounty')),
  admin_unit_name text not null,
  task_id text unique,
  task_status text not null default 'queued'
    check (task_status in ('queued', 'submitted', 'running', 'done', 'failed', 'expired')),
  start_date date not null,
  end_date date not null,
  submitted_at timestamptz,
  last_checked_at timestamptz,
  completed_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (admin_unit_id, spatial_scope)
);

alter table public.administrative_satellite_appeears_tasks enable row level security;
revoke all on table public.administrative_satellite_appeears_tasks from anon, authenticated;
grant all on table public.administrative_satellite_appeears_tasks to service_role;

comment on table public.administrative_satellite_appeears_tasks is
  'Private service-managed NASA AppEEARS asynchronous HLS area-extraction tasks; one active task per verified Uganda administrative unit.';
