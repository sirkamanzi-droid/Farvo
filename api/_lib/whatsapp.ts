import { createHmac, timingSafeEqual } from 'node:crypto';

export type WhatsAppInboundMessage = {
  providerMessageId: string;
  senderWaId: string;
  messageType: string;
  text: string | null;
  providerTimestamp: string | null;
  requestsOptOut: boolean;
};

export function verifyWhatsAppSignature(rawBody: string | Buffer, signature: unknown, appSecret: string): boolean {
  if (typeof signature !== 'string' || !/^sha256=[a-f0-9]{64}$/i.test(signature) || !appSecret) return false;
  const expected = Buffer.from('sha256=' + createHmac('sha256', appSecret).update(rawBody).digest('hex'));
  const received = Buffer.from(signature);
  return expected.length === received.length && timingSafeEqual(expected, received);
}

export function parseWhatsAppInbound(payload: unknown): WhatsAppInboundMessage[] {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return [];
  const root = payload as Record<string, unknown>;
  if (root.object !== 'whatsapp_business_account' || !Array.isArray(root.entry)) return [];
  const messages: WhatsAppInboundMessage[] = [];
  for (const entry of root.entry) {
    if (!entry || typeof entry !== 'object' || !Array.isArray((entry as any).changes)) continue;
    for (const change of (entry as any).changes) {
      const value = change?.value;
      if (!value || !Array.isArray(value.messages)) continue;
      for (const message of value.messages) {
        if (!message || typeof message !== 'object' || typeof message.id !== 'string' ||
          typeof message.from !== 'string' || !/^\d{6,20}$/.test(message.from)) continue;
        const type = typeof message.type === 'string' ? message.type.slice(0, 40) : 'unknown';
        let text: string | null = null;
        if (type === 'text' && typeof message.text?.body === 'string') text = message.text.body.slice(0, 4000);
        if (type === 'button' && typeof message.button?.text === 'string') text = message.button.text.slice(0, 500);
        if (type === 'interactive') {
          const interactive = message.interactive;
          if (typeof interactive?.button_reply?.title === 'string') text = interactive.button_reply.title.slice(0, 500);
          else if (typeof interactive?.list_reply?.title === 'string') text = interactive.list_reply.title.slice(0, 500);
        }
        messages.push({
          providerMessageId: message.id.slice(0, 200),
          senderWaId: message.from,
          messageType: type,
          text,
          providerTimestamp: typeof message.timestamp === 'string' && /^\d{9,12}$/.test(message.timestamp) ? message.timestamp : null,
          requestsOptOut: typeof text === 'string' && /^(stop|unsubscribe|cancel|quit|end)$/i.test(text.trim()),
        });
      }
    }
  }
  return messages;
}


export async function sendWhatsAppText(to: string, text: string): Promise<string> {
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN;
  const version = process.env.WHATSAPP_GRAPH_API_VERSION || 'v27.0';
  if (!phoneNumberId || !accessToken) {
    throw new Error('WhatsApp Cloud API sending is not configured.');
  }
  if (!/^v\d+\.\d+$/.test(version) || !/^\d{6,20}$/.test(to)) {
    throw new Error('WhatsApp Cloud API configuration or recipient is invalid.');
  }
  const body = text.trim().slice(0, 3800);
  if (!body) throw new Error('WhatsApp message cannot be empty.');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(`https://graph.facebook.com/${version}/${phoneNumberId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to,
        type: 'text',
        text: { preview_url: false, body },
      }),
      signal: controller.signal,
    });
    const payload = await response.json().catch(() => ({})) as Record<string, any>;
    if (!response.ok) {
      const code = typeof payload.error?.code === 'number' ? payload.error.code : response.status;
      throw new Error(`WhatsApp send failed (${code}).`);
    }
    const messageId = payload.messages?.[0]?.id;
    if (typeof messageId !== 'string' || !messageId) throw new Error('WhatsApp did not confirm the outbound message.');
    return messageId;
  } catch (error) {
    if (controller.signal.aborted) throw new Error('WhatsApp send timed out.');
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}


export type WhatsAppStatusUpdate = {
  providerMessageId: string;
  status: string;
  recipientWaId: string | null;
  providerTimestamp: string | null;
  errors: Array<{ code?: number; title?: string; message?: string }>;
};

export function parseWhatsAppStatusUpdates(payload: unknown): WhatsAppStatusUpdate[] {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return [];
  const root = payload as Record<string, unknown>;
  if (root.object !== 'whatsapp_business_account' || !Array.isArray(root.entry)) return [];
  const updates: WhatsAppStatusUpdate[] = [];
  for (const entry of root.entry) {
    if (!entry || typeof entry !== 'object' || !Array.isArray((entry as any).changes)) continue;
    for (const change of (entry as any).changes) {
      const statuses = change?.value?.statuses;
      if (!Array.isArray(statuses)) continue;
      for (const status of statuses) {
        if (!status || typeof status.id !== 'string' || typeof status.status !== 'string') continue;
        const timestamp = typeof status.timestamp === 'string' && /^\d{9,12}$/.test(status.timestamp)
          ? new Date(Number(status.timestamp) * 1000).toISOString()
          : null;
        const errors = Array.isArray(status.errors) ? status.errors.slice(0, 3).map((item: any) => ({
          ...(typeof item?.code === 'number' ? { code: item.code } : {}),
          ...(typeof item?.title === 'string' ? { title: item.title.slice(0, 160) } : {}),
          ...(typeof item?.message === 'string' ? { message: item.message.slice(0, 300) } : {}),
        })) : [];
        updates.push({
          providerMessageId: status.id.slice(0, 200),
          status: status.status.slice(0, 40),
          recipientWaId: typeof status.recipient_id === 'string' && /^\d{6,20}$/.test(status.recipient_id)
            ? status.recipient_id
            : null,
          providerTimestamp: timestamp,
          errors,
        });
      }
    }
  }
  return updates;
}

export async function sendWhatsAppTemplate(
  to: string,
  templateName: string,
  languageCode: string,
  parameters: string[],
): Promise<string> {
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN;
  const version = process.env.WHATSAPP_GRAPH_API_VERSION || 'v27.0';
  if (!phoneNumberId || !accessToken) throw new Error('WhatsApp Cloud API sending is not configured.');
  if (
    !/^v\d+\.\d+$/.test(version) ||
    !/^\d{6,20}$/.test(to) ||
    !/^[a-z0-9_]{1,512}$/.test(templateName) ||
    !/^[a-z]{2}(?:_[A-Z]{2})?$/.test(languageCode) ||
    !Array.isArray(parameters) ||
    parameters.length < 1 ||
    parameters.length > 10 ||
    parameters.some(value => typeof value !== 'string' || !value.trim() || value.length > 1024)
  ) {
    throw new Error('WhatsApp template configuration or parameters are invalid.');
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(`https://graph.facebook.com/${version}/${phoneNumberId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to,
        type: 'template',
        template: {
          name: templateName,
          language: { code: languageCode },
          components: [{
            type: 'body',
            parameters: parameters.map(text => ({ type: 'text', text })),
          }],
        },
      }),
      signal: controller.signal,
    });
    const payload = await response.json().catch(() => ({})) as Record<string, any>;
    if (!response.ok) {
      const code = typeof payload.error?.code === 'number' ? payload.error.code : response.status;
      throw new Error(`WhatsApp template send failed (${code}).`);
    }
    const messageId = payload.messages?.[0]?.id;
    if (typeof messageId !== 'string' || !messageId) throw new Error('WhatsApp did not confirm the template message.');
    return messageId;
  } catch (error) {
    if (controller.signal.aborted) throw new Error('WhatsApp template send timed out.');
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}
