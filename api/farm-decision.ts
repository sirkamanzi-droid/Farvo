import type { VercelRequest, VercelResponse } from './_lib/types.js';
import { createHash, randomInt } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { enforceApiRateLimit } from './_lib/rateLimit.js';
import { loadFarmContext } from './_lib/farmContext.js';
import { buildCarePlanFollowUps } from './_lib/farmFeedback.js';
import { buildAgriculturalAssessment, type IntelligenceWeather } from './_lib/agriculturalIntelligence.js';
import { createAdminDatabase } from './_lib/watchdog.js';
import { parseWhatsAppInbound, parseWhatsAppStatusUpdates, sendWhatsAppText, verifyWhatsAppSignature } from './_lib/whatsapp.js';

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
    const { data, error } = await db.from('farmer_whatsapp_connections')
      .select('wa_id,connected_at,whatsapp_proactive_consent_at,whatsapp_opted_out_at')
      .eq('user_id', userId).maybeSingle();
    if (error) throw error;
    const proactiveAvailable = Boolean(
      process.env.WHATSAPP_TEMPLATE_FARM_ALERT &&
      process.env.WHATSAPP_TEMPLATE_FARM_ALERT_APPROVED === 'true' &&
      process.env.WHATSAPP_PHONE_NUMBER_ID &&
      process.env.WHATSAPP_ACCESS_TOKEN
    );
    return res.status(200).json({
      connected: Boolean(data),
      waId: data?.wa_id ? data.wa_id.slice(-4).padStart(data.wa_id.length, '•') : null,
      connectedAt: data?.connected_at || null,
      proactiveAvailable,
      proactiveEnabled: Boolean(data?.whatsapp_proactive_consent_at && !data?.whatsapp_opted_out_at),
    });
  }
  if (action === 'set-proactive-consent') {
    const enabled = body.enabled === true;
    if (enabled && !(
      process.env.WHATSAPP_TEMPLATE_FARM_ALERT &&
      process.env.WHATSAPP_TEMPLATE_FARM_ALERT_APPROVED === 'true' &&
      process.env.WHATSAPP_PHONE_NUMBER_ID &&
      process.env.WHATSAPP_ACCESS_TOKEN
    )) {
      return res.status(503).json({ error: 'WhatsApp farm alerts are not activated yet. The official approved message template must be configured first.' });
    }
    const { data: existing, error: existingError } = await db.from('farmer_whatsapp_connections')
      .select('whatsapp_proactive_consent_at')
      .eq('user_id', userId).maybeSingle();
    if (existingError) throw existingError;
    if (!existing) return res.status(409).json({ error: 'Connect WhatsApp before enabling farm alerts.' });
    const previousConsent = existing.whatsapp_proactive_consent_at || null;
    const nextConsent = enabled ? new Date().toISOString() : null;
    const { error: updateError } = await db.from('farmer_whatsapp_connections').update({
      whatsapp_proactive_consent_at: nextConsent,
      whatsapp_opted_out_at: enabled ? null : new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }).eq('user_id', userId);
    if (updateError) throw updateError;
    const { error: eventError } = await db.from('farmer_whatsapp_consent_events').insert({
      user_id: userId,
      previous_consent_at: previousConsent,
      new_consent_at: nextConsent,
      source: 'account_settings',
    });
    if (eventError) throw eventError;
    return res.status(200).json({ proactiveEnabled: enabled });
  }
  if (action === 'disconnect') {
    const { error } = await db.from('farmer_whatsapp_connections').delete().eq('user_id', userId);
    if (error) throw error;
    return res.status(200).json({ connected: false });
  }
  return res.status(400).json({ error: 'Unknown WhatsApp account action.' });
}

async function sendAndRecordWhatsAppReply(
  db: ReturnType<typeof createAdminDatabase>,
  to: string,
  userId: string | null,
  messageText: string,
  kind = 'kato_reply',
  inboundProviderMessageId = 'system',
) {
  const requestKey = `whatsapp:${inboundProviderMessageId}:${kind}`;
  let outboundId: string;
  const { data: created, error: createError } = await db.from('whatsapp_outbound_messages').insert({
    request_key: requestKey,
    user_id: userId,
    recipient_wa_id: to,
    message_kind: kind,
    message_text: messageText.slice(0, 4000),
    status: 'pending',
  }).select('id').maybeSingle();
  if (!createError) {
    if (!created?.id) throw new Error('Could not reserve the WhatsApp reply.');
    outboundId = created.id;
  } else if (createError.code === '23505') {
    const { data: existing, error: existingError } = await db.from('whatsapp_outbound_messages')
      .select('id,status,provider_message_id')
      .eq('request_key', requestKey).single();
    if (existingError) throw existingError;
    if (existing.status === 'sent' || existing.status === 'pending') return existing.provider_message_id || null;
    const { error: retryError } = await db.from('whatsapp_outbound_messages')
      .update({ status: 'pending', last_error: null })
      .eq('id', existing.id).eq('status', 'failed');
    if (retryError) throw retryError;
    outboundId = existing.id;
  } else {
    throw createError;
  }

  let providerMessageId: string;
  try {
    providerMessageId = await sendWhatsAppText(to, messageText);
  } catch (error) {
    await db.from('whatsapp_outbound_messages').update({
      status: 'failed',
      last_error: error instanceof Error ? error.message.slice(0, 300) : 'WhatsApp send failed.',
    }).eq('id', outboundId);
    throw error;
  }
  const { error: updateError } = await db.from('whatsapp_outbound_messages').update({
    provider_message_id: providerMessageId,
    status: 'sent',
    sent_at: new Date().toISOString(),
    last_error: null,
  }).eq('id', outboundId);
  if (updateError) {
    // Meta has already accepted the send. Leave the reservation pending so a
    // webhook retry does not create a duplicate farmer-facing message.
    console.error('WhatsApp outbound audit update failed after provider acceptance:', updateError.message);
  }
  return providerMessageId;
}

async function listFarmerFarms(db: ReturnType<typeof createAdminDatabase>, userId: string) {
  const { data, error } = await db.from('farms')
    .select('id,label,district_name,crop,created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: true })
    .limit(20);
  if (error) throw error;
  return data || [];
}

function formatFarmChoices(farms: Array<Record<string, any>>) {
  return farms.map((farm, index) =>
    `${index + 1}. ${String(farm.label || 'My farm').slice(0, 60)} — ${String(farm.district_name || 'District not recorded').slice(0, 60)}`
  ).join('\n');
}

async function processWhatsAppKatoMessage(
  db: ReturnType<typeof createAdminDatabase>,
  message: ReturnType<typeof parseWhatsAppInbound>[number],
  userId: string,
) {
  const text = (message.text || '').trim();
  const farms = await listFarmerFarms(db, userId);
  if (!farms.length) {
    await sendAndRecordWhatsAppReply(db, message.senderWaId, userId,
      'Your WhatsApp is linked, but no farm is registered on this Omulimi account yet. Open Omulimi, add your farm, then message Kato again.', 'account_help', message.providerMessageId);
    return;
  }

  const stateResult = await db.from('whatsapp_conversation_state')
    .select('farm_id,conversation_id')
    .eq('user_id', userId)
    .maybeSingle();
  if (stateResult.error) throw stateResult.error;
  let selectedFarmId = stateResult.data?.farm_id || null;
  let conversationId = stateResult.data?.conversation_id || null;

  if (/^(farms|my farms|list farms)$/i.test(text)) {
    await sendAndRecordWhatsAppReply(db, message.senderWaId, userId,
      `Your farms in Omulimi:\n${formatFarmChoices(farms)}\n\nTo choose one, reply USE followed by its number (for example: USE 1).`, 'farm_selection', message.providerMessageId);
    return;
  }

  const useMatch = text.match(/^USE\s+(\d{1,2})$/i);
  if (useMatch) {
    const index = Number(useMatch[1]) - 1;
    const farm = farms[index];
    if (!farm) {
      await sendAndRecordWhatsAppReply(db, message.senderWaId, userId,
        `I couldn't find that farm number. Reply FARMS to see your list.\n\n${formatFarmChoices(farms)}`, 'farm_selection', message.providerMessageId);
      return;
    }
    const { error } = await db.from('whatsapp_conversation_state').upsert({
      user_id: userId, farm_id: farm.id, conversation_id: null, updated_at: new Date().toISOString(),
    }, { onConflict: 'user_id' });
    if (error) throw error;
    await sendAndRecordWhatsAppReply(db, message.senderWaId, userId,
      `Selected ${farm.label || 'your farm'} in ${farm.district_name || 'your saved district'}. Ask Kato your farming question.`, 'farm_selection', message.providerMessageId);
    return;
  }

  if (!selectedFarmId) {
    conversationId = null;
    if (farms.length > 1) {
      await sendAndRecordWhatsAppReply(db, message.senderWaId, userId,
        `Which farm are you asking about?\n${formatFarmChoices(farms)}\n\nReply USE 1, USE 2, and so on. You can change farms any time by sending FARMS.`, 'farm_selection', message.providerMessageId);
      return;
    }
    selectedFarmId = farms[0].id;
  }
  let farm = farms.find(item => item.id === selectedFarmId);
  if (!farm) {
    selectedFarmId = null;
    conversationId = null;
    if (farms.length > 1) {
      await sendAndRecordWhatsAppReply(db, message.senderWaId, userId,
        `Your previously selected farm is no longer available. Reply FARMS to choose another.\n${formatFarmChoices(farms)}`, 'farm_selection', message.providerMessageId);
      return;
    }
    selectedFarmId = farms[0].id;
    farm = farms[0];
  }

  const recentSince = new Date(Date.now() - 5 * 60 * 1000).toISOString();
  const { count: recentMessages, error: rateError } = await db.from('whatsapp_inbound_messages')
    .select('id', { count: 'exact', head: true })
    .eq('sender_wa_id', message.senderWaId)
    .eq('message_type', 'text')
    .gte('received_at', recentSince)
    .in('processing_status', ['processing', 'processed']);
  if (rateError) throw rateError;
  if ((recentMessages || 0) > 5) {
    await sendAndRecordWhatsAppReply(db, message.senderWaId, userId,
      'You have sent several messages in a short time. Please wait a few minutes, then send your next question.', 'rate_limit', message.providerMessageId);
    return;
  }

  if (!conversationId) {
    const { data: created, error } = await db.from('kato_conversations').insert({
      user_id: userId, farm_id: selectedFarmId, title: 'WhatsApp chat',
      district_name: farm?.district_name || null, crop_name: farm?.crop || null,
    }).select('id').single();
    if (error) throw error;
    conversationId = created.id;
    const { error: stateError } = await db.from('whatsapp_conversation_state').upsert({
      user_id: userId, farm_id: selectedFarmId, conversation_id: conversationId, updated_at: new Date().toISOString(),
    }, { onConflict: 'user_id' });
    if (stateError) throw stateError;
  }

  const question = text.slice(0, 3500);
  const farmerEventKey = `whatsapp:${message.providerMessageId}:farmer`;
  const assistantEventKey = `whatsapp:${message.providerMessageId}:assistant`;
  const { data: existingAssistantEvent, error: existingAssistantError } = await db.from('farm_events')
    .select('source_record_id')
    .eq('idempotency_key', assistantEventKey)
    .maybeSingle();
  if (existingAssistantError) throw existingAssistantError;
  if (existingAssistantEvent?.source_record_id) {
    const { data: existingAnswer, error: existingAnswerError } = await db.from('kato_messages')
      .select('content')
      .eq('id', existingAssistantEvent.source_record_id)
      .eq('user_id', userId)
      .maybeSingle();
    if (existingAnswerError) throw existingAnswerError;
    if (typeof existingAnswer?.content === 'string') {
      await sendAndRecordWhatsAppReply(db, message.senderWaId, userId, existingAnswer.content, 'kato_reply', message.providerMessageId);
      return;
    }
  }

  const { data: existingFarmerEvent, error: existingFarmerError } = await db.from('farm_events')
    .select('source_record_id')
    .eq('idempotency_key', farmerEventKey)
    .maybeSingle();
  if (existingFarmerError) throw existingFarmerError;
  let questionAlreadySaved = Boolean(existingFarmerEvent?.source_record_id);
  if (!questionAlreadySaved) {
    const { data: savedQuestion, error: questionError } = await db.from('kato_messages').insert({
      conversation_id: conversationId, user_id: userId, role: 'user', content: question,
    }).select('id').single();
    if (questionError) throw questionError;
    const { error: eventError } = await db.from('farm_events').insert({
      user_id: userId, farm_id: selectedFarmId, event_type: 'farmer_reply', source: 'farmer',
      source_record_type: 'kato_messages', source_record_id: savedQuestion.id,
      idempotency_key: farmerEventKey,
      payload: { conversation_id: conversationId, role: 'user', channel: 'whatsapp', message_length: question.length },
    });
    if (eventError && eventError.code !== '23505') {
      await db.from('kato_messages').delete().eq('id', savedQuestion.id).eq('user_id', userId);
      throw eventError;
    }
    if (eventError?.code === '23505') {
      await db.from('kato_messages').delete().eq('id', savedQuestion.id).eq('user_id', userId);
    }
  }

  const { data: historyRows, error: historyError } = await db.from('kato_messages')
    .select('role,content')
    .eq('user_id', userId)
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: false })
    .limit(12);
  if (historyError) throw historyError;
  const messages = (historyRows || []).reverse()
    .filter(row => (row.role === 'user' || row.role === 'assistant') && typeof row.content === 'string')
    .slice(-12);
  const host = process.env.VERCEL_URL || process.env.VERCEL_PROJECT_PRODUCTION_URL;
  const internalSecret = process.env.WHATSAPP_INTERNAL_SECRET;
  if (!host || !internalSecret) throw new Error('Internal Kato bridge is not configured.');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 19000);
  let response: Response;
  let raw = '';
  try {
    response = await fetch(`https://${host.replace(/^https?:\/\//, '')}/api/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-omulimi-internal-secret': internalSecret,
        'x-omulimi-user-id': userId,
      },
      body: JSON.stringify({
        messages, farmId: selectedFarmId,
        districtName: farm?.district_name || null,
        cropName: farm?.crop || null,
        weatherContext: null, weatherDistrictName: null,
      }),
      signal: controller.signal,
    });
    raw = await response.text();
  } finally {
    clearTimeout(timeout);
  }
  if (!response.ok) throw new Error(`Kato returned HTTP ${response.status}.`);
  let answer = '';
  let completed = false;
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const event = JSON.parse(line) as { text?: string; content?: string; done?: boolean; error?: string };
    if (event.error) throw new Error(event.error);
    if (typeof event.text === 'string') answer += event.text;
    if (event.done) { completed = true; if (typeof event.content === 'string') answer = event.content; }
  }
  answer = answer.trim();
  if (!completed || !answer) throw new Error('Kato did not complete a response.');

  const { data: savedAnswer, error: answerError } = await db.from('kato_messages').insert({
    conversation_id: conversationId, user_id: userId, role: 'assistant', content: answer,
  }).select('id').single();
  if (answerError) throw answerError;
  const { error: adviceError } = await db.from('farm_events').insert({
    user_id: userId, farm_id: selectedFarmId, event_type: 'advice', source: 'kato',
    source_record_type: 'kato_messages', source_record_id: savedAnswer.id,
    related_event_id: null,
    idempotency_key: assistantEventKey,
    payload: { conversation_id: conversationId, role: 'assistant', channel: 'whatsapp' },
  });
  if (adviceError && adviceError.code !== '23505') {
    await db.from('kato_messages').delete().eq('id', savedAnswer.id).eq('user_id', userId);
    throw adviceError;
  }
  if (adviceError?.code === '23505') {
    await db.from('kato_messages').delete().eq('id', savedAnswer.id).eq('user_id', userId);
    const { data: winningEvent, error: winningEventError } = await db.from('farm_events')
      .select('source_record_id').eq('idempotency_key', assistantEventKey).single();
    if (winningEventError) throw winningEventError;
    const { data: winningAnswer, error: winningAnswerError } = await db.from('kato_messages')
      .select('content').eq('id', winningEvent.source_record_id).eq('user_id', userId).single();
    if (winningAnswerError) throw winningAnswerError;
    await sendAndRecordWhatsAppReply(db, message.senderWaId, userId, winningAnswer.content, 'kato_reply', message.providerMessageId);
    return;
  }
  await db.from('kato_conversations').update({
    title: question.slice(0, 58), updated_at: new Date().toISOString(),
  }).eq('id', conversationId).eq('user_id', userId);
  await sendAndRecordWhatsAppReply(db, message.senderWaId, userId, answer, 'kato_reply', message.providerMessageId);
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
  const statusUpdates = parseWhatsAppStatusUpdates(payload);
  if (!messages.length && !statusUpdates.length) return res.status(200).json({ ok: true, received: 0, statuses: 0 });
  try {
    const db = createAdminDatabase();
    for (const update of statusUpdates) {
      const { data: outbound, error: outboundError } = await db.from('whatsapp_outbound_messages')
        .select('id,delivery_log_id')
        .eq('provider_message_id', update.providerMessageId)
        .maybeSingle();
      if (outboundError) throw outboundError;
      if (!outbound) continue;
      const { error: statusError } = await db.from('whatsapp_outbound_messages').update({
        provider_status: update.status,
        provider_status_at: update.providerTimestamp || new Date().toISOString(),
        provider_error: update.errors,
      }).eq('id', outbound.id);
      if (statusError) throw statusError;
      if (update.status === 'failed' && outbound.delivery_log_id) {
        await db.from('farmer_intelligence_delivery_log').update({
          status: 'failed',
          failure_reason: update.errors.map(item => item.title || item.message || String(item.code || '')).join('; ').slice(0, 500) || 'WhatsApp provider reported delivery failure.',
        }).eq('id', outbound.delivery_log_id);
      }
    }
    for (const message of messages) {
      const text = (message.text || '').trim();
      const linkMatch = text.match(/^LINK\s+(\d{6})$/i);
      const storedText = linkMatch ? '[link-code-submitted]' : (message.text || null);
      let inboundId: string | null = null;
      const { data: inserted, error: insertError } = await db.from('whatsapp_inbound_messages').insert({
        provider_message_id: message.providerMessageId,
        sender_wa_id: message.senderWaId,
        message_type: message.messageType,
        message_text: storedText,
        provider_timestamp: message.providerTimestamp ? new Date(Number(message.providerTimestamp) * 1000).toISOString() : null,
        requests_opt_out: message.requestsOptOut,
        processing_status: 'processing',
      }).select('id').maybeSingle();
      if (!insertError) {
        inboundId = inserted?.id || null;
      } else if (insertError.code === '23505') {
        const { data: existing, error: existingError } = await db.from('whatsapp_inbound_messages')
          .select('id,processing_status').eq('provider_message_id', message.providerMessageId).single();
        if (existingError) throw existingError;
        if (!['failed', 'received', 'queued'].includes(existing.processing_status)) continue;
        const { data: claimed, error: claimError } = await db.from('whatsapp_inbound_messages')
          .update({ processing_status: 'processing' })
          .eq('id', existing.id).in('processing_status', ['failed', 'received', 'queued'])
          .select('id').maybeSingle();
        if (claimError) throw claimError;
        inboundId = claimed?.id || null;
      } else {
        throw insertError;
      }
      if (!inboundId) continue;

      try {
        if (linkMatch) {
          const { data: alreadyConnected, error: alreadyConnectedError } = await db.from('farmer_whatsapp_connections')
            .select('user_id').eq('wa_id', message.senderWaId).maybeSingle();
          if (alreadyConnectedError) throw alreadyConnectedError;
          if (alreadyConnected) {
            await sendAndRecordWhatsAppReply(db, message.senderWaId, alreadyConnected.user_id,
              'This WhatsApp number is already connected to an Omulimi account. You can ask Kato your farming question here.', 'account_linked', message.providerMessageId);
          } else {
            const recentSince = new Date(Date.now() - 10 * 60 * 1000).toISOString();
            const { count, error: rateError } = await db.from('whatsapp_inbound_messages')
              .select('id', { count: 'exact', head: true })
              .eq('sender_wa_id', message.senderWaId)
              .eq('message_text', '[link-code-submitted]')
              .gte('received_at', recentSince);
            if (rateError) throw rateError;
            if ((count || 0) > 5) {
              await sendAndRecordWhatsAppReply(db, message.senderWaId, null,
                'Too many linking attempts. Please wait a few minutes and request a new code in Omulimi Account Settings.', 'account_help', message.providerMessageId);
            } else {
              const codeHash = createHash('sha256').update(linkMatch[1]).digest('hex');
              const { data: linkResult, error: linkError } = await db.rpc('consume_whatsapp_link_challenge', {
                p_code_hash: codeHash, p_wa_id: message.senderWaId,
              });
              if (linkError) throw linkError;
              if (linkResult === 'linked') {
                const { data: newConnection } = await db.from('farmer_whatsapp_connections')
                  .select('user_id').eq('wa_id', message.senderWaId).maybeSingle();
                await sendAndRecordWhatsAppReply(db, message.senderWaId, newConnection?.user_id || null,
                  'WhatsApp is now connected to your Omulimi account. You can ask Kato about any of your registered farms here. Connecting WhatsApp does not turn on proactive farm updates.', 'account_linked', message.providerMessageId);
              } else if (linkResult === 'number_already_linked') {
                await sendAndRecordWhatsAppReply(db, message.senderWaId, null,
                  'This WhatsApp number is already connected to another Omulimi account. If you think this is a mistake, contact Omulimi support.', 'account_help', message.providerMessageId);
              } else {
                await sendAndRecordWhatsAppReply(db, message.senderWaId, null,
                  'That linking code is invalid or expired. Return to Omulimi Account Settings and request a fresh code.', 'account_help', message.providerMessageId);
              }
            }
          }
        } else {
          const { data: connection, error: connectionError } = await db.from('farmer_whatsapp_connections')
            .select('user_id').eq('wa_id', message.senderWaId).maybeSingle();
          if (connectionError) throw connectionError;
          if (!connection) {
            await sendAndRecordWhatsAppReply(db, message.senderWaId, null,
              'To use Kato here, first sign in to Omulimi, open Account Settings, and connect this WhatsApp number.', 'account_help', message.providerMessageId);
          } else if (message.requestsOptOut) {
            const { data: previous, error: previousError } = await db.from('farmer_whatsapp_connections')
              .select('whatsapp_proactive_consent_at').eq('user_id', connection.user_id).maybeSingle();
            if (previousError) throw previousError;
            const { error: optOutError } = await db.from('farmer_whatsapp_connections')
              .update({ whatsapp_proactive_consent_at: null, whatsapp_opted_out_at: new Date().toISOString(), updated_at: new Date().toISOString() })
              .eq('user_id', connection.user_id);
            if (optOutError) throw optOutError;
            const { error: consentEventError } = await db.from('farmer_whatsapp_consent_events').insert({
              user_id: connection.user_id,
              previous_consent_at: previous?.whatsapp_proactive_consent_at || null,
              new_consent_at: null,
              source: 'whatsapp_stop',
            });
            if (consentEventError) throw consentEventError;
            await sendAndRecordWhatsAppReply(db, message.senderWaId, connection.user_id,
              'You are opted out of proactive WhatsApp farm updates. You can still message Kato whenever you need farming help.', 'opt_out_confirmation', message.providerMessageId);
          } else if (typeof message.text !== 'string' || !message.text.trim()) {
            await sendAndRecordWhatsAppReply(db, message.senderWaId, connection.user_id,
              'I can read text messages right now. Please type your farming question to Kato.', 'unsupported_message', message.providerMessageId);
          } else {
            await processWhatsAppKatoMessage(db, message, connection.user_id);
          }
        }
        await db.from('whatsapp_inbound_messages').update({
          processing_status: 'processed', processed_at: new Date().toISOString(),
        }).eq('id', inboundId);
      } catch (processingError) {
        await db.from('whatsapp_inbound_messages').update({ processing_status: 'failed' }).eq('id', inboundId);
        throw processingError;
      }
    }
    return res.status(200).json({ ok: true, received: messages.length, statuses: statusUpdates.length });
  } catch (error) {
    console.error('WhatsApp inbound processing failed:', error instanceof Error ? error.message : 'Unknown error');
    return res.status(500).json({ error: 'The WhatsApp message could not be processed.' });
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
    if (!(await enforceApiRateLimit(req, res, { scope: 'farm-decision', identity: authData.user.id, limit: 30, windowSeconds: 60 }))) return;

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
