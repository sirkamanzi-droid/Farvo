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
          typeof message.from !== 'string' || !/^\\d{6,20}$/.test(message.from)) continue;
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
          providerTimestamp: typeof message.timestamp === 'string' && /^\\d{9,12}$/.test(message.timestamp) ? message.timestamp : null,
          requestsOptOut: typeof text === 'string' && /^(stop|unsubscribe|cancel|quit|end)$/i.test(text.trim()),
        });
      }
    }
  }
  return messages;
}
