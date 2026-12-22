import assert from 'node:assert/strict';
import test from 'node:test';
import { isValidE164PhoneNumber, normalizePhoneNumber } from './phoneNumber';

test('normalizes common Ugandan local mobile numbers to E.164', () => {
  assert.equal(normalizePhoneNumber('0772123456'), '+256772123456');
});

test('accepts an already international Ugandan number', () => {
  assert.equal(normalizePhoneNumber('+256 772 123 456'), '+256772123456');
});

test('normalizes a country-code number without the plus sign', () => {
  assert.equal(normalizePhoneNumber('256772123456'), '+256772123456');
});

test('validates E.164 numbers', () => {
  assert.equal(isValidE164PhoneNumber('+256772123456'), true);
  assert.equal(isValidE164PhoneNumber('+12025550123'), true);
  assert.equal(isValidE164PhoneNumber('0772123456'), false);
  assert.equal(isValidE164PhoneNumber('+0256772123456'), false);
  assert.equal(isValidE164PhoneNumber('+256abc123456'), false);
});
