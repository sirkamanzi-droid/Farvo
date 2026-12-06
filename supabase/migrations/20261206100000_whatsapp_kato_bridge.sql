-- WhatsApp conversations reuse Kato's existing farm memory but remain a
-- separate channel. Connecting a number never grants proactive consent.
alter table public.farmer_whatsapp_connections
  add column if not exists whatsapp_proactive_consent_at timestamptz,
  add column if not exists whatsapp_opted_out_at timestamptz;

create table if not exists public.whatsapp_conversation_state (
  user_id uuid primary key references auth.users(id) on delete cascade,
  farm_id uuid references public.farms(id) on delete set null,
  conversation_id uuid references public.kato_conversations(id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.whatsapp_conversation_state enable row level security;
revoke all on public.whatsapp_conversation_state from anon, authenticated;
grant all on public.whatsapp_conversation_state to service_role;

alter table public.whatsapp_inbound_messages
  drop constraint if exists whatsapp_inbound_messages_processing_status_check;
alter table public.whatsapp_inbound_messages
  add constraint whatsapp_inbound_messages_processing_status_check
  check (processing_status in ('received', 'processing', 'awaiting_link', 'queued', 'processed', 'ignored', 'failed'));

create table if not exists public.whatsapp_outbound_messages (
  id uuid primary key default gen_random_uuid(),
  request_key text not null unique,
  provider_message_id text unique,
  user_id uuid references auth.users(id) on delete set null,
  recipient_wa_id text not null check (recipient_wa_id ~ '^[0-9]{6,20}
);
alter table public.whatsapp_outbound_messages enable row level security;
revoke all on public.whatsapp_outbound_messages from anon, authenticated;
grant all on public.whatsapp_outbound_messages to service_role;
),
  message_kind text not null default 'kato_reply',
  message_text text not null check (char_length(message_text) <= 4000),
  status text not null default 'pending' check (status in ('pending', 'sent', 'failed')),
  last_error text,
  sent_at timestamptz
);
alter table public.whatsapp_outbound_messages enable row level security;
revoke all on public.whatsapp_outbound_messages from anon, authenticated;
grant all on public.whatsapp_outbound_messages to service_role;
