import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createHash, randomInt } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { loadFarmContext } from './_lib/farmContext.js';
import { buildCarePlanFollowUps } from './_lib/farmFeedback.js';
import { buildAgriculturalAssessment, type IntelligenceWeather } from './_lib/agriculturalIntelligence.js';
import { createAdminDatabase } from './_lib/watchdog.js';
import { parseWhatsAppInbound, verifyWhatsAppSignature } from './_lib/whatsapp.js';

export const config = { api: { bodyParser: false }, maxDuration: 30 };

async function readRawBody(req: VercelRequest): Promise<Buffer> {
  const existing = (req as VercelRequest & { rawBody?: string | Buffer }).rawBody;
  if (typeof existing === 'string') return Buffer.from(existing, 'utf8');
  if (Buffer.isBuffer(existing)) return existing;
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += part.length;
    if (total > 1024 * 1024) throw new Error('Request body exceeds 1 MB.');
    chunks.push(part);
  }
  return Buffer.concat(chunks);
}


async function handleWhatsAppLink(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' });
  const authorization = req.headers.authorization || '';
  const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  const url = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!token || !url || !key) return res.status(401).json({ error: 'Sign in to manage WhatsApp.' });
  const auth = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: userData, error: userError } = await auth.auth.getUser(token);
  if (userError || !userData.user) return res.status(401).json({ error: 'Your session is invalid.' });
  let body: Record<string, unknown> = {};
  try {
    const raw = await readRawBody(req);
    const parsed = raw.length ? JSON.parse(raw.toString('utf8')) : {};
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) body = parsed as Record<string, unknown>;
  } catch { return res.status(400).json({ error: 'Invalid request body.' }); }
  const action = body.action;
  const db = createAdminDatabase();
  const userId = userData.user.id;
  if (action === 'create') {
    const businessNumber = process.env.WHATSAPP_DISPLAY_NUMBER;
    if (!businessNumber || !process.env.WHATSAPP_VERIFY_TOKEN || !process.env.WHATSAPP_APP_SECRET) {
      return res.status(503).json({ error: 'Omulimi WhatsApp is not activated yet. Account linking will open after the official business number is configured.' });
    }
    const { data: existing } = await db.from('farmer_whatsapp_connections').select('wa_id,connected_at').eq('user_id', userId).maybeSingle();
    if (existing) return res.status(409).json({ error: 'WhatsApp is already connected.', connected: true });
    const recentSince = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const { count } = await db.from('whatsapp_link_challenges').select('id', { count: 'exact', head: true }).eq('user_id', userId).gte('created_at', recentSince);
    if ((count || 0) >= 3) return res.status(429).json({ error: 'Please wait before requesting another code.' });
    const code = String(randomInt(100000, 1000000));
    const codeHash = createHash('sha256').update(code).digest('hex');
    const { error } = await db.from('whatsapp_link_challenges').insert({ user_id: userId, code_hash: codeHash, expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString() });
    if (error) throw error;
    return res.status(200).json({ code, businessNumber, expiresInMinutes: 10, instruction: 'Send LINK followed by this code to the official Omulimi WhatsApp number.' });
  }
  if (action === 'status') {
    const { data, error } = await db.from('farmer_whatsapp_connections').select('wa_id,connected_at').eq('user_id', userId).maybeSingle();
    if (error) throw error;
    return res.status(200).json({ connected: Boolean(data), waId: data?.wa_id ? data.wa_id.slice(-4).padStart(data.wa_id.length, '•') : null, connectedAt: data?.connected_at || null });
  }
  if (action === 'disconnect') {
    const { error } = await db.from('farmer_whatsapp_connections').delete().eq('user_id', userId);
    if (error) throw error;
    return res.status(200).json({ connected: false });
  }
  return res.status(400).json({ error: 'Unknown WhatsApp account action.' });
}

async function handleWhatsAppWebhook(req: VercelRequest, res: VercelResponse) {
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
    rawBody = await readRawBody(req);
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
    for (const message of messages) {
      const match = typeof message.text === 'string' ? message.text.trim().match(/^LINK\\s+(\\d{6})$/i) : null;
      if (!match) continue;
      const codeHash = createHash('sha256').update(match[1]).digest('hex');
      const { data: challenge } = await db.from('whatsapp_link_challenges')
        .select('id,user_id,expires_at,attempts')
        .eq('code_hash', codeHash).is('consumed_at', null).gt('expires_at', new Date().toISOString())
        .lt('attempts', 5).maybeSingle();
      if (!challenge) continue;
      const { error: linkError } = await db.from('farmer_whatsapp_connections').upsert({
        user_id: challenge.user_id, wa_id: message.senderWaId, updated_at: new Date().toISOString(),
      }, { onConflict: 'user_id' });
      if (linkError) throw linkError;
      const { error: consumeError } = await db.from('whatsapp_link_challenges')
        .update({ consumed_at: new Date().toISOString() }).eq('id', challenge.id).is('consumed_at', null);
      if (consumeError) throw consumeError;
      message.text = '[account-link-confirmation]';
    }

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

function safeWeather(value: unknown): IntelligenceWeather | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const source = value as Record<string, unknown>;
  const numeric = ['temperature', 'relativeHumidity', 'soilMoisture', 'precipitation'];
  const currentSource = source.current && typeof source.current === 'object' && !Array.isArray(source.current)
    ? source.current as Record<string, unknown> : {};
  const current: Record<string, number | string> = {};
  for (const key of numeric) {
    const candidate = currentSource[key];
    if (typeof candidate === 'number' && Number.isFinite(candidate)) current[key] = candidate;
  }
  if (typeof currentSource.time === 'string') {
    const time = currentSource.time.slice(0, 40).replace(/[^0-9T:+.Z -]/g, '');
    if (time) current.time = time;
  }
  const daily = (Array.isArray(source.daily) ? source.daily.slice(0, 7) : []).flatMap(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return [];
    const row = item as Record<string, unknown>;
    const clean: Record<string, number | string> = {};
    if (typeof row.date === 'string') clean.date = row.date.slice(0, 10).replace(/[^0-9-]/g, '');
    if (typeof row.precipitation === 'number' && Number.isFinite(row.precipitation)) clean.precipitation = row.precipitation;
    return [clean];
  });
  return Object.keys(current).length || daily.length ? { current, daily } : null;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const channel = typeof req.query.channel === 'string'
    ? req.query.channel
    : Array.isArray(req.query.channel) ? req.query.channel[0] : '';
  if (channel === 'whatsapp-webhook') return handleWhatsAppWebhook(req, res);
  if (channel === 'whatsapp-link') return handleWhatsAppLink(req, res);

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const authorization = req.headers.authorization || '';
    const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
    const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
    const supabaseKey = process.env.VITE_SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_PUBLISHABLE_KEY;
    if (!token || !supabaseUrl || !supabaseKey) {
      return res.status(401).json({ error: 'Please sign in to view your farm priorities.' });
    }

    // This function disables Vercel's JSON parser so the same function can
    // safely verify Meta's raw-body signature. Parse normal farm-decision JSON here.
    let parsedBody = req.body;
    if (parsedBody === undefined) {
      const raw = await readRawBody(req);
      try { parsedBody = raw.length ? JSON.parse(raw.toString('utf8')) : {}; }
      catch { return res.status(400).json({ error: 'Invalid request body.' }); }
    }
    const body = parsedBody && typeof parsedBody === 'object' && !Array.isArray(parsedBody) ? parsedBody as Record<string, unknown> : {};
    const farmId = typeof body.farmId === 'string' ? body.farmId.trim() : '';
    if (!farmId || farmId.length > 80) {
      return res.status(400).json({ error: 'A valid farm ID is required.' });
    }

    const supabase = createClient(supabaseUrl, supabaseKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
    const { data: authData, error: authError } = await supabase.auth.getUser(token);
    if (authError || !authData.user) {
      return res.status(401).json({ error: 'Your session is invalid. Please sign in again.' });
    }

    const context = await loadFarmContext(supabase, authData.user.id, farmId);
    if (!context) return res.status(404).json({ error: 'That farm is not available in your account.' });

    const assessment = buildAgriculturalAssessment(context, safeWeather(body.weather));
    res.setHeader('Cache-Control', 'private, no-store');
    const supportUpdates = context.farmEvents
      .filter(event => event.source === 'agronomist' && event.related_event_id)
      .flatMap(event => {
        const payload = event.payload && typeof event.payload === 'object' && !Array.isArray(event.payload) ? event.payload as Record<string, unknown> : {};
        if (payload.kind !== 'farm_support_update' || !['investigating', 'guidance_sent', 'resolved'].includes(String(payload.status))) return [];
        return [{
          requestId: String(event.related_event_id),
          status: payload.status,
          note: typeof payload.note === 'string' ? payload.note.slice(0, 500) : '',
          updatedAt: typeof event.occurred_at === 'string' ? event.occurred_at : null,
        }];
      })
      .sort((left, right) => String(right.updatedAt || '').localeCompare(String(left.updatedAt || '')))
      .slice(0, 5);
    const carePlanFollowUps = buildCarePlanFollowUps(context.cropCarePlans, context.farmEvents);
    return res.status(200).json({ decisionBrief: assessment.decisionBrief, supportUpdates, carePlanFollowUps });
  } catch (error) {
    console.error('Farm decision request failed:', error instanceof Error ? error.message : 'Unknown error');
    return res.status(503).json({ error: 'Farm priorities are temporarily unavailable. Please try again shortly.' });
  }
}
