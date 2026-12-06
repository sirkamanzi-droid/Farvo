import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { parseWhatsAppInbound, verifyWhatsAppSignature } from './whatsapp.js';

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
