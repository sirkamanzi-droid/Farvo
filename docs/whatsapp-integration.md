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
- Outbound message IDs and message records are stored in the private server-side audit table.

## Important limits

- Linking WhatsApp does not enable proactive messages. WhatsApp proactive consent is stored separately and remains off by default.
- This implementation sends immediate replies to farmer-initiated messages only. Proactive alerts, scheduled updates, approved templates and delivery-status processing are not enabled.
- Free-form replies must stay within Meta's customer-service messaging window after the farmer messages Omulimi. Messages outside that window require an approved template and appropriate consent.
- The webhook is not ready for farmers until the official Meta business number and server credentials are configured and a full live test is completed.

## Server-side Vercel environment variables

Set these only in Vercel project environment settings. Never use client-side `VITE_*` variables for secrets, commit them, or paste them into chat.

- `WHATSAPP_VERIFY_TOKEN`: random token chosen for the Meta webhook verification handshake.
- `WHATSAPP_APP_SECRET`: Meta app secret used for webhook signature validation.
- `WHATSAPP_DISPLAY_NUMBER`: official business number shown to farmers in Account Settings.
- `WHATSAPP_PHONE_NUMBER_ID`: Meta's WhatsApp business phone-number ID.
- `WHATSAPP_ACCESS_TOKEN`: server-side token with the required WhatsApp messaging permission.
- `WHATSAPP_GRAPH_API_VERSION`: optional pinned Graph API version; defaults to `v27.0`.
- `WHATSAPP_INTERNAL_SECRET`: long random secret shared only by the webhook worker and internal Kato endpoint.
- Existing server-side `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and `GROQ_API_KEY` are also required.

The application host is taken from Vercel's deployment environment. Do not expose any of these credentials to the browser.

## Meta webhook configuration

Callback URL:

`https://omulimiapp.vercel.app/api/whatsapp/webhook`

Subscribe to the WhatsApp `messages` webhook field. The endpoint validates signatures and deduplicates redelivered message IDs.

## Farmer flow

1. Farmer signs in to Omulimi and opens Account Settings.
2. Farmer chooses Connect WhatsApp and receives a one-time code.
3. Farmer sends `LINK <code>` to the official Omulimi WhatsApp number.
4. The signed webhook consumes the code atomically and confirms the connection.
5. Farmer asks Kato a question. If multiple farms are saved, Kato asks which farm to use.
6. Kato's answer is saved to the same Farm Memory timeline and returned through WhatsApp.
7. Sending STOP turns off WhatsApp proactive consent. No proactive WhatsApp messages are currently dispatched.

## Before opening to farmers

- Configure Meta's official business account, phone number, webhook subscription and server credentials with an authorised adult/organisation representative where required.
- Add the separate WhatsApp proactive-consent control in Account Settings before implementing proactive delivery.
- Implement approved-template delivery and message-status webhooks only when there is a verified business need.
- Test account linking, cross-account isolation, multiple-farm selection, Kato Farm Memory continuity, STOP, duplicate webhook delivery, provider failures and the customer-service window using a real test business number.
- Do not claim the channel is live until the complete end-to-end test passes.

## Tests

Run:

`npm run test:whatsapp`

Tests cover webhook signature validation, inbound message parsing, opt-out detection and malformed payload handling.
