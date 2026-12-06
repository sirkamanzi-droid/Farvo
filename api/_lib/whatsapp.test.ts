import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { parseWhatsAppInbound, parseWhatsAppStatusUpdates, sendWhatsAppTemplate, sendWhatsAppText, verifyWhatsAppSignature } from './whatsapp.js';

test('WhatsApp signature verification accepts the exact signed raw body only', () => {
  const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [] });
  const secret = 'test-secret';
  const signature = 'sha256=' + createHmac('sha256', secret).update(body).digest('hex');
  assert.equal(verifyWhatsAppSignature(body, signature, secret), true);
  assert.equal(verifyWhatsAppSignature(body + ' ', signature, secret), false);
  assert.equal(verifyWhatsAppSignature(body, 'sha256=bad', secret), false);
});

test('WhatsApp parser extracts inbound text and recognises opt-out words', () => {
  const messages = parseWhatsAppInbound({
    object: 'whatsapp_business_account',
    entry: [{ changes: [{ value: { messages: [
      { id: 'wamid.1', from: '256700000001', timestamp: '1796500000', type: 'text', text: { body: 'Hello Kato' } },
      { id: 'wamid.2', from: '256700000002', timestamp: '1796500001', type: 'text', text: { body: ' STOP ' } },
    ] } }] }],
  });
  assert.equal(messages.length, 2);
  assert.equal(messages[0].text, 'Hello Kato');
  assert.equal(messages[0].requestsOptOut, false);
  assert.equal(messages[1].requestsOptOut, true);
});

test('WhatsApp parser ignores unrelated or malformed webhook payloads', () => {
  assert.deepEqual(parseWhatsAppInbound({ object: 'not_whatsapp', entry: [] }), []);
  assert.deepEqual(parseWhatsAppInbound(null), []);
});


test('WhatsApp Cloud API sender validates recipient and version before network access', async () => {
  const oldPhoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const oldToken = process.env.WHATSAPP_ACCESS_TOKEN;
  const oldVersion = process.env.WHATSAPP_GRAPH_API_VERSION;
  process.env.WHATSAPP_PHONE_NUMBER_ID = '123456789';
  process.env.WHATSAPP_ACCESS_TOKEN = 'test-token';
  process.env.WHATSAPP_GRAPH_API_VERSION = 'v27.0';
  try {
    await assert.rejects(sendWhatsAppText('not-a-phone', 'hello'), /configuration or recipient is invalid/);
    process.env.WHATSAPP_GRAPH_API_VERSION = 'latest';
    await assert.rejects(sendWhatsAppText('256700000001', 'hello'), /configuration or recipient is invalid/);
  } finally {
    if (oldPhoneId === undefined) delete process.env.WHATSAPP_PHONE_NUMBER_ID; else process.env.WHATSAPP_PHONE_NUMBER_ID = oldPhoneId;
    if (oldToken === undefined) delete process.env.WHATSAPP_ACCESS_TOKEN; else process.env.WHATSAPP_ACCESS_TOKEN = oldToken;
    if (oldVersion === undefined) delete process.env.WHATSAPP_GRAPH_API_VERSION; else process.env.WHATSAPP_GRAPH_API_VERSION = oldVersion;
  }
});

test('WhatsApp Cloud API sender posts text using the configured version', async () => {
  const oldPhoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const oldToken = process.env.WHATSAPP_ACCESS_TOKEN;
  const oldVersion = process.env.WHATSAPP_GRAPH_API_VERSION;
  const originalFetch = globalThis.fetch;
  let requestedUrl = '';
  let requestBody: Record<string, any> = {};
  process.env.WHATSAPP_PHONE_NUMBER_ID = '123456789';
  process.env.WHATSAPP_ACCESS_TOKEN = 'test-token';
  process.env.WHATSAPP_GRAPH_API_VERSION = 'v27.0';
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    requestedUrl = String(input);
    requestBody = JSON.parse(String(init?.body || '{}'));
    return new Response(JSON.stringify({ messages: [{ id: 'wamid.test' }] }), { status: 200 });
  }) as typeof fetch;
  try {
    const id = await sendWhatsAppText('256700000001', 'Hello from Kato');
    assert.equal(id, 'wamid.test');
    assert.equal(requestedUrl, 'https://graph.facebook.com/v27.0/123456789/messages');
    assert.equal(requestBody.to, '256700000001');
    assert.equal(requestBody.text.body, 'Hello from Kato');
  } finally {
    globalThis.fetch = originalFetch;
    if (oldPhoneId === undefined) delete process.env.WHATSAPP_PHONE_NUMBER_ID; else process.env.WHATSAPP_PHONE_NUMBER_ID = oldPhoneId;
    if (oldToken === undefined) delete process.env.WHATSAPP_ACCESS_TOKEN; else process.env.WHATSAPP_ACCESS_TOKEN = oldToken;
    if (oldVersion === undefined) delete process.env.WHATSAPP_GRAPH_API_VERSION; else process.env.WHATSAPP_GRAPH_API_VERSION = oldVersion;
  }
});


test('WhatsApp delivery status parser accepts Meta status receipts and ignores malformed data', () => {
  const updates = parseWhatsAppStatusUpdates({
    object: 'whatsapp_business_account',
    entry: [{
      changes: [{
        value: {
          statuses: [{
            id: 'wamid.delivery-1',
            status: 'delivered',
            recipient_id: '256700000001',
            timestamp: '1796550000',
          }],
        },
      }],
    }],
  });
  assert.equal(updates.length, 1);
  assert.equal(updates[0].providerMessageId, 'wamid.delivery-1');
  assert.equal(updates[0].status, 'delivered');
  assert.equal(updates[0].recipientWaId, '256700000001');
  assert.equal(parseWhatsAppStatusUpdates({ object: 'wrong', entry: [] }).length, 0);
});

test('WhatsApp template sender posts approved template parameters', async () => {
  const oldPhoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const oldToken = process.env.WHATSAPP_ACCESS_TOKEN;
  const oldVersion = process.env.WHATSAPP_GRAPH_API_VERSION;
  const originalFetch = globalThis.fetch;
  let requestedUrl = '';
  let requestBody: Record<string, any> = {};
  process.env.WHATSAPP_PHONE_NUMBER_ID = '123456789';
  process.env.WHATSAPP_ACCESS_TOKEN = 'test-token';
  process.env.WHATSAPP_GRAPH_API_VERSION = 'v27.0';
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    requestedUrl = String(input);
    requestBody = JSON.parse(String(init?.body || '{}'));
    return new Response(JSON.stringify({ messages: [{ id: 'wamid.template-test' }] }), { status: 200 });
  }) as typeof fetch;
  try {
    const id = await sendWhatsAppTemplate('256700000001', 'omulimi_farm_alert', 'en_US', ['Crop alert', 'Rainfall may affect planting.', 'Your farm is in the affected district.']);
    assert.equal(id, 'wamid.template-test');
    assert.equal(requestedUrl, 'https://graph.facebook.com/v27.0/123456789/messages');
    assert.equal(requestBody.type, 'template');
    assert.equal(requestBody.template.name, 'omulimi_farm_alert');
    assert.equal(requestBody.template.components[0].parameters.length, 3);
  } finally {
    globalThis.fetch = originalFetch;
    if (oldPhoneId === undefined) delete process.env.WHATSAPP_PHONE_NUMBER_ID; else process.env.WHATSAPP_PHONE_NUMBER_ID = oldPhoneId;
    if (oldToken === undefined) delete process.env.WHATSAPP_ACCESS_TOKEN; else process.env.WHATSAPP_ACCESS_TOKEN = oldToken;
    if (oldVersion === undefined) delete process.env.WHATSAPP_GRAPH_API_VERSION; else process.env.WHATSAPP_GRAPH_API_VERSION = oldVersion;
  }
});
