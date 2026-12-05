import test from 'node:test';
import assert from 'node:assert/strict';
import { assetsMatch, geographyMatches, isInAppDeliveryEligible } from './watchdog.ts';

const farm = {
  id: 'farm-1',
  region: 'Western',
  district_name: 'Ntungamo',
  subcounty: 'Rubaare',
  parish: 'Rubaare',
  village: 'Kibingo',
  crop: 'maize',
};

test('global intelligence never directly matches a farm, even if country_code is UG', () => {
  assert.equal(geographyMatches(farm, { country_code: 'UG', geography_scope: 'global' }), false);
});

test('foreign-country intelligence cannot match a Ugandan farm', () => {
  assert.equal(geographyMatches(farm, { country_code: 'KE', geography_scope: 'national' }), false);
  assert.equal(geographyMatches(farm, { country_code: 'RW', geography_scope: 'district', district: 'Ntungamo' }), false);
});

test('Uganda national coverage requires an explicit Uganda country code', () => {
  assert.equal(geographyMatches(farm, { country_code: 'UG', geography_scope: 'national' }), true);
  assert.equal(geographyMatches(farm, { geography_scope: 'national' }), false);
});

test('regional coverage must match the farm region', () => {
  assert.equal(geographyMatches(farm, { country_code: 'UG', geography_scope: 'region', region: 'Western' }), true);
  assert.equal(geographyMatches(farm, { country_code: 'UG', geography_scope: 'region', region: 'Eastern' }), false);
  assert.equal(geographyMatches(farm, { country_code: 'KE', geography_scope: 'region', region: 'Western' }), false);
});

test('district coverage must match the farm district', () => {
  assert.equal(geographyMatches(farm, { country_code: 'UG', geography_scope: 'district', district: 'Ntungamo' }), true);
  assert.equal(geographyMatches(farm, { country_code: 'UG', geography_scope: 'district', district: 'Mbarara' }), false);
});

test('local coverage requires both district and a matching named local area', () => {
  assert.equal(geographyMatches(farm, {
    country_code: 'UG', geography_scope: 'local', district: 'Ntungamo', metadata: { local_area: 'Rubaare' },
  }), true);
  assert.equal(geographyMatches(farm, {
    country_code: 'UG', geography_scope: 'local', district: 'Mbarara', metadata: { local_area: 'Rubaare' },
  }), false);
});

test('crop matching requires an overlap when the item names affected crops', () => {
  assert.equal(assetsMatch(farm, [{ farm_id: 'farm-1', crop_name: 'Maize' }], [], {
    affected_crops: ['maize'], affected_livestock: [],
  }), true);
  assert.equal(assetsMatch(farm, [{ farm_id: 'farm-1', crop_name: 'Beans' }], [], {
    affected_crops: ['maize'], affected_livestock: [],
  }), false);
});

test('livestock matching can independently establish asset relevance', () => {
  assert.equal(assetsMatch(farm, [], [{ farm_id: 'farm-1', species: 'cattle' }], {
    affected_crops: [], affected_livestock: ['cattle'],
  }), true);
});

test('in-app dispatch requires explicit proactive consent and in-app channel preference', () => {
  assert.equal(isInAppDeliveryEligible({ proactive_contact_consent_at: '2026-12-01T00:00:00Z', preferred_channel: 'in_app' }), true);
  assert.equal(isInAppDeliveryEligible({ proactive_contact_consent_at: null, preferred_channel: 'in_app' }), false);
  assert.equal(isInAppDeliveryEligible({ proactive_contact_consent_at: '2026-12-01T00:00:00Z', preferred_channel: 'whatsapp' }), false);
  assert.equal(isInAppDeliveryEligible({ preferred_channel: 'in_app' }), false);
});
