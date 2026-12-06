# Omulimi WhatsApp integration — foundation status

## Current implementation

This branch adds the first provider boundary for the official WhatsApp Business Platform Cloud API:

- `GET /api/whatsapp/webhook` supports Meta's webhook subscription challenge.
- `POST /api/whatsapp/webhook` requires an HMAC SHA-256 signature over the exact raw request body.
- Incoming text, button and list-reply messages are parsed with bounded field lengths.
- Provider message IDs are persisted idempotently in the private `whatsapp_inbound_messages` ledger.
- The ledger is inaccessible to anon/authenticated Supabase roles; only the server service role can write/read it.
- STOP, UNSUBSCRIBE, CANCEL, QUIT and END are flagged in the inbound record.

## Deliberately not enabled yet

This is a foundation, not a live farmer channel. It does **not** yet:

- Link a WhatsApp number to a farmer account.
- Send Kato replies or access Farm Memory from WhatsApp.
- Send proactive alerts, templates, or any outbound messages.
- Enable the WhatsApp option in farmer communication preferences.

No outbound message is sent by this implementation. Keep the channel unavailable until account linking, opt-in/opt-out handling, Kato integration, delivery receipts, retry/idempotency behavior, retention controls and end-to-end tests are complete.

## Configuration

Set these as server-side Vercel environment variables only after an authorized adult/organization representative has completed the official Meta business setup:

- `WHATSAPP_VERIFY_TOKEN`: a random webhook verification token chosen for this integration.
- `WHATSAPP_APP_SECRET`: the Meta app secret used to validate `X-Hub-Signature-256`.

Never put either value in client-side `VITE_*` variables, source control, or chat messages. The webhook also requires the existing server-side Supabase URL and service-role secret.

Configure the Meta webhook callback URL as:

`https://omulimiapp.vercel.app/api/whatsapp/webhook`

Subscribe to the `messages` webhook field. Do not configure outbound messaging yet.

## Next implementation stages

1. Add authenticated in-app WhatsApp account linking with a short-lived, one-time code; never ask farmers to send their Omulimi PIN in WhatsApp.
2. Add number ownership verification and secure link/unlink flows.
3. Route inbound messages through the existing Kato service and Farm Memory with the same farm ownership and evidence rules as app chat.
4. Persist consent separately for WhatsApp; STOP must revoke WhatsApp proactive consent immediately and be idempotent.
5. Add approved-template delivery, delivery status webhooks, retries and cost controls only after a real Meta test account is configured.
6. Add tests for account linking, cross-account isolation, STOP, duplicates, webhook signatures, message-window/template rules and end-to-end Kato conversations.

## Tests

Run:

`npm run test:whatsapp`

The tests cover signature verification, inbound text extraction, opt-out keyword recognition and malformed payload rejection.
