create table if not exists public.whatsapp_inbound_messages (
  id uuid primary key default gen_random_uuid(),
  provider_message_id text not null unique,
  sender_wa_id text not null,
  message_type text not null,
  message_text text,
  provider_timestamp timestamptz,
  requests_opt_out boolean not null default false,
  processing_status text not null default 'received'
    check (processing_status in ('received', 'awaiting_link', 'queued', 'processed', 'ignored', 'failed')),
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint whatsapp_sender_wa_id_format check (sender_wa_id ~ '^[0-9]{6,20}$'),
  constraint whatsapp_message_text_length check (message_text is null or char_length(message_text) <= 4000)
);

create index if not exists whatsapp_inbound_sender_received_idx
  on public.whatsapp_inbound_messages (sender_wa_id, received_at desc);

create index if not exists whatsapp_inbound_pending_idx
  on public.whatsapp_inbound_messages (processing_status, received_at)
  where processing_status in ('received', 'awaiting_link', 'queued', 'failed');

alter table public.whatsapp_inbound_messages enable row level security;
revoke all on public.whatsapp_inbound_messages from anon, authenticated;
grant all on public.whatsapp_inbound_messages to service_role;

comment on table public.whatsapp_inbound_messages is
  'Private WhatsApp Cloud API inbound event ledger. No farmer-facing processing or replies are enabled by this foundation migration.';
