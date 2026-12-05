import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createAdminDatabase } from '../_lib/watchdog.js';
import { parseWhatsAppInbound, verifyWhatsAppSignature } from '../_lib/whatsapp.js';

// Meta signs the exact request bytes. Disable Vercel's JSON parser so the
// handler can verify the signature before parsing or trusting the payload.
export const config = { api: { bodyParser: false }, maxDuration: 10 };

async function readRawRequestBody(req: VercelRequest): Promise<Buffer> {
  const existing = (req as VercelRequest & { rawBody?: string | Buffer }).rawBody;
  if (typeof existing === 'string') return Buffer.from(existing, 'utf8');
  if (Buffer.isBuffer(existing)) return existing;

  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += part.length;
    if (total > 1024 * 1024) throw new Error('Webhook payload exceeds 1 MB.');
    chunks.push(part);
  }
  return Buffer.concat(chunks);
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  const verifyToken = process.env.WHATSAPP_VERIFY_TOKEN;
  const appSecret = process.env.WHATSAPP_APP_SECRET;

  if (req.method === 'GET') {
    if (!verifyToken) return res.status(503).send('WhatsApp webhook is not configured.');
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];
    if (mode === 'subscribe' && token === verifyToken && typeof challenge === 'string') {
      return res.status(200).send(challenge);
    }
    return res.status(403).send('Webhook verification failed.');
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  if (!verifyToken || !appSecret) return res.status(503).json({ error: 'WhatsApp webhook is not configured.' });

  let rawBody: Buffer;
  try {
    rawBody = await readRawRequestBody(req);
  } catch {
    return res.status(413).json({ error: 'Webhook payload is too large.' });
  }
  if (!rawBody.length) return res.status(400).json({ error: 'Raw request body is required for signature verification.' });
  if (!verifyWhatsAppSignature(rawBody, req.headers['x-hub-signature-256'], appSecret)) {
    return res.status(401).json({ error: 'Invalid webhook signature.' });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return res.status(400).json({ error: 'Invalid webhook payload.' });
  }

  const messages = parseWhatsAppInbound(payload);
  if (!messages.length) return res.status(200).json({ ok: true, received: 0 });

  try {
    const db = createAdminDatabase();
    const { error } = await db.from('whatsapp_inbound_messages').upsert(
      messages.map(message => ({
        provider_message_id: message.providerMessageId,
        sender_wa_id: message.senderWaId,
        message_type: message.messageType,
        message_text: message.text,
        provider_timestamp: message.providerTimestamp
          ? new Date(Number(message.providerTimestamp) * 1000).toISOString()
          : null,
        requests_opt_out: message.requestsOptOut,
        processing_status: 'received',
      })),
      { onConflict: 'provider_message_id', ignoreDuplicates: true },
    );
    if (error) throw error;
    return res.status(200).json({ ok: true, received: messages.length });
  } catch (error) {
    console.error('WhatsApp inbound persistence failed:', error instanceof Error ? error.message : 'Unknown error');
    return res.status(500).json({ error: 'The webhook event could not be saved.' });
  }
}
