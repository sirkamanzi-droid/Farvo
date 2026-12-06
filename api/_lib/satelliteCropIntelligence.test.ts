import test from 'node:test';
import assert from 'node:assert/strict';
import { assessSatelliteCropIntelligence } from './satelliteCropIntelligence.js';

const now = Date.parse('2026-12-06T12:00:00Z');
function row(date: string, value: number, overrides: Record<string, unknown> = {}) {
  return {
    observation_date: date, index_name: 'NDVI', mean_value: value,
    valid_pixel_percent: 85, cloud_percent: 10, sample_count: 40,
    spatial_scope: 'subcounty', spatial_resolution_m: 10,
    source: 'Microsoft Planetary Computer Sentinel-2 L2A', ...overrides,
  };
}

test('requires four valid observations before reporting a trend', () => {
  const result = assessSatelliteCropIntelligence([
    row('2026-11-01', 0.62), row('2026-11-10', 0.61), row('2026-11-20', 0.60),
  ], 'subcounty', now);
  assert.equal(result.status, 'insufficient_data');
  assert.equal(result.observationsUsed, 3);
});

test('detects material decline against three recent baseline observations', () => {
  const result = assessSatelliteCropIntelligence([
    row('2026-10-20', 0.70), row('2026-11-01', 0.69),
    row('2026-11-12', 0.71), row('2026-12-01', 0.52),
  ], 'subcounty', now);
  assert.equal(result.status, 'declining');
  assert.equal(result.scope, 'subcounty');
  assert.ok(result.absoluteChange !== null && result.absoluteChange <= -0.12);
  assert.match(result.limitation, /individual field/);
  assert.match(result.explanation, /does not establish/);
});

test('excludes observations with inadequate valid-pixel coverage', () => {
  const result = assessSatelliteCropIntelligence([
    row('2026-10-20', 0.70), row('2026-11-01', 0.69),
    row('2026-11-12', 0.71), row('2026-12-01', 0.30, { valid_pixel_percent: 25 }),
  ], 'subcounty', now);
  assert.equal(result.status, 'insufficient_data');
});

test('rejects stale and wrong-scope observations', () => {
  const stale = assessSatelliteCropIntelligence([
    row('2026-08-01', 0.70), row('2026-08-10', 0.69),
    row('2026-08-20', 0.71), row('2026-08-30', 0.50),
  ], 'subcounty', now);
  assert.equal(stale.status, 'insufficient_data');
  const wrongScope = assessSatelliteCropIntelligence([
    row('2026-10-20', 0.70, { spatial_scope: 'district' }),
    row('2026-11-01', 0.69, { spatial_scope: 'district' }),
    row('2026-11-12', 0.71, { spatial_scope: 'district' }),
    row('2026-12-01', 0.50, { spatial_scope: 'district' }),
  ], 'subcounty', now);
  assert.equal(wrongScope.status, 'insufficient_data');
});

test('does not assess unverified locations', () => {
  const result = assessSatelliteCropIntelligence([
    row('2026-10-20', 0.70), row('2026-11-01', 0.69),
    row('2026-11-12', 0.71), row('2026-12-01', 0.50),
  ], null, now);
  assert.equal(result.status, 'unavailable');
});
