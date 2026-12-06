# Omulimi WhatsApp integration

## Current implementation

Omulimi uses the official WhatsApp Business Platform Cloud API.

- `GET /api/whatsapp/webhook` supports Meta's webhook verification challenge.
- `POST /api/whatsapp/webhook` verifies the HMAC SHA-256 signature against the exact raw request body before parsing it.
- Inbound provider message IDs are deduplicated. Failed processing can be retried when Meta redelivers the same event.
- Account linking happens from Farmer Account Settings using a short-lived, one-time code. The farmer sends `LINK 123456` to the official Omulimi number; the signed webhook binds the sender to the authenticated Omulimi account.
- A connected sender can use Kato. WhatsApp messages are saved in the existing `kato_messages`, `kato_conversations` and `farm_events` records, so Kato can use the same farm memory and evidence rules as app chat.
- Farmers with multiple farms can send `FARMS` and choose one with `USE 1`, `USE 2`, etc.
- `STOP`, `UNSUBSCRIBE`, `CANCEL`, `QUIT` and `END` revoke WhatsApp proactive-message consent. This does not disconnect the account or prevent a farmer from initiating a new Kato conversation.
- Provider delivery receipts are stored against outbound message IDs.
- Proactive farm alerts use approved WhatsApp templates, require a separate opt-in in Account Settings, and are matched against verified farm geography and registered crops/livestock.
- Routine proactive delivery is limited to one per farmer in seven days across channels. The urgent exception is only available for a verified threat explicitly marked `urgent_approved` by an authorised reviewer.

## Important limits

- Linking WhatsApp does not enable proactive messages.
- Proactive WhatsApp alerts are disabled unless the approved template name and approval flag are configured and the farmer explicitly opts in.
- Only current, published, verified, farm-relevant intelligence is eligible.
- Immediate replies to farmer-initiated messages use text. Proactive messages use approved templates, so they can be sent outside Meta's customer-service window.
- The urgent exception is not active unless the reviewed intelligence item carries `metadata.urgent_approved = true`.
- The webhook is not ready for farmers until the official Meta business number and server credentials are configured and a full live test is completed.

## Server-side Vercel environment variables

Set these only in Vercel project environment settings. Never use client-side `VITE_*` variables for secrets, commit them, or paste them into chat.

- `WHATSAPP_VERIFY_TOKEN`: random token chosen for the Meta webhook verification handshake.
- `WHATSAPP_APP_SECRET`: Meta app secret used for webhook signature validation.
- `WHATSAPP_DISPLAY_NUMBER`: official business number shown to farmers in Account Settings.
- `WHATSAPP_PHONE_NUMBER_ID`: Meta's WhatsApp business phone-number ID.
- `WHATSAPP_ACCESS_TOKEN`: server-side token with the required WhatsApp messaging permission.
- `WHATSAPP_INTERNAL_SECRET`: long random secret (at least 32 characters) shared only by the webhook worker and internal Kato endpoint.
- `WHATSAPP_GRAPH_API_VERSION`: optional pinned Graph API version; defaults to `v27.0`.
- `WHATSAPP_TEMPLATE_FARM_ALERT`: exact name of the approved three-parameter farm-alert template.
- `WHATSAPP_TEMPLATE_LANGUAGE`: approved template language code; defaults to `en_US`.
- `WHATSAPP_TEMPLATE_FARM_ALERT_APPROVED`: set to `true` only after Meta has approved the template.
- Existing server-side `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `GROQ_API_KEY` and `CRON_SECRET` are also required.

The application host is taken from Vercel's deployment environment. Do not expose any of these credentials to the browser.

## Meta webhook configuration

Callback URL:

`https://omulimiapp.vercel.app/api/whatsapp/webhook`

Subscribe to the WhatsApp `messages` webhook field. The endpoint validates signatures, deduplicates inbound messages and records outbound delivery receipts.

## Approved template format

Create and obtain approval for a utility template with three body placeholders, in this order:

1. Alert title: `{{1}}`
2. Short verified summary: `{{2}}`
3. Why it is relevant to the farmer's saved farm: `{{3}}`

The template name and language code must match the Vercel environment variables exactly. Do not set the approval flag until Meta confirms approval.

## Farmer flow

1. Farmer signs in to Omulimi and opens Account Settings.
2. Farmer chooses Connect WhatsApp and receives a one-time code.
3. Farmer sends `LINK <code>` to the official Omulimi WhatsApp number.
4. The signed webhook consumes the code atomically and confirms the connection.
5. Farmer asks Kato a question. If multiple farms are saved, Kato asks which farm to use.
6. Kato's answer is saved to the same Farm Memory timeline and returned through WhatsApp.
7. If approved templates are configured, the farmer may separately enable proactive WhatsApp farm alerts in Account Settings.
8. Sending STOP disables proactive WhatsApp alerts. The farmer can still message Kato.

## Delivery controls

- The delivery reservation checks current verified intelligence, verified farm location, geography/assets relevance, WhatsApp link status and explicit WhatsApp consent.
- Routine messages share the seven-day cap with in-app proactive delivery.
- The dispatch runs immediately after publication for the first batch and drains any remaining queue daily at 06:45 UTC.
- The sender rechecks consent immediately before sending; queued messages are cancelled if the farmer has disconnected or opted out.
- Meta delivery receipts update the outbound audit and failed delivery ledger.
- No proactive WhatsApp message is sent without an approved template.

## Before opening to farmers

- Configure Meta's official business account, business number, webhook subscription and server credentials with an authorised adult/organisation representative where required.
- Create and obtain approval for the farm-alert utility template before enabling the approval flag.
- Test account linking, cross-account isolation, multiple-farm selection, Kato Farm Memory continuity, STOP, consent toggling, duplicate webhook delivery, delivery failures, weekly caps and template delivery with a real test business number.
- Do not claim the channel is live until the complete end-to-end test passes.

## Tests

Run:

`npm run test:whatsapp`

Tests cover webhook signature validation, inbound message parsing, opt-out detection, delivery-status parsing and WhatsApp Cloud API text/template payloads.
