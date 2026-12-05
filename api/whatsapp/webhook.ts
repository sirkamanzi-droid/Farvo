import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createAdminDatabase } from '../_lib/watchdog.js';
import { parseWhatsAppInbound, verifyWhatsAppSignature } from '../_lib/whatsapp.js';

export const config = { maxDuration: 10 };

function rawRequestBody(req: VercelRequest): string | Buffer | null {
  const raw = (req as VercelRequest & { rawBody?: string | Buffer }).rawBody;
  return typeof raw === 'string' || Buffer.isBuffer(raw) ? raw : null;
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

  const rawBody = rawRequestBody(req);
  if (!rawBody) return res.status(400).json({ error: 'Raw request body is required for signature verification.' });
  if (!verifyWhatsAppSignature(rawBody, req.headers['x-hub-signature-256'], appSecret)) {
    return res.status(401).json({ error: 'Invalid webhook signature.' });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(typeof rawBody === 'string' ? rawBody : rawBody.toString('utf8'));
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
