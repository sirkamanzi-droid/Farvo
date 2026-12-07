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
  assert.equal(result.latestQualityApprovedObservation?.observationDate, '2026-11-20');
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
  assert.equal(result.latestQualityApprovedObservation?.observationDate, '2026-12-01');
});

test('excludes observations with inadequate valid-pixel coverage', () => {
  const result = assessSatelliteCropIntelligence([
    row('2026-10-20', 0.70), row('2026-11-01', 0.69),
    row('2026-11-12', 0.71), row('2026-12-01', 0.30, { valid_pixel_percent: 25 }),
  ], 'subcounty', now);
  assert.equal(result.status, 'insufficient_data');
  assert.equal(result.latestQualityApprovedObservation?.observationDate, '2026-11-12');
});

test('rejects the real-world low-coverage pattern but preserves the latest older approved observation', () => {
  const result = assessSatelliteCropIntelligence([
    row('2026-08-24', 0.23),
    row('2026-09-08', 0.43),
    row('2026-10-23', 0.40),
    row('2026-11-29', 0.42, {
      valid_pixel_percent: 1.3,
      sample_count: 11950,
    }),
  ], 'subcounty', now);
  assert.equal(result.status, 'insufficient_data');
  assert.equal(result.observationsUsed, 3);
  assert.equal(result.latestObservationAt, null);
  assert.equal(result.latestQualityApprovedObservation?.observationDate, '2026-10-23');
  assert.equal(result.latestQualityApprovedObservation?.ageDays, 44);
  assert.equal(result.latestQualityApprovedObservation?.validPixelPercent, 85);
});

test('requires a usable observation within 30 days even when four older records exist', () => {
  const result = assessSatelliteCropIntelligence([
    row('2026-09-01', 0.40),
    row('2026-09-15', 0.42),
    row('2026-10-01', 0.41),
    row('2026-10-23', 0.39),
  ], 'subcounty', now);
  assert.equal(result.status, 'insufficient_data');
  assert.equal(result.observationsUsed, 4);
  assert.match(result.explanation, /more than 30 days old/);
  assert.equal(result.latestQualityApprovedObservation?.observationDate, '2026-10-23');
});

test('rejects stale and wrong-scope observations', () => {
  const stale = assessSatelliteCropIntelligence([
    row('2026-08-01', 0.70), row('2026-08-10', 0.69),
    row('2026-08-20', 0.71), row('2026-08-30', 0.50),
  ], 'subcounty', now);
  assert.equal(stale.status, 'insufficient_data');
  assert.equal(stale.latestQualityApprovedObservation?.observationDate, '2026-08-30');
  const wrongScope = assessSatelliteCropIntelligence([
    row('2026-10-20', 0.70, { spatial_scope: 'district' }),
    row('2026-11-01', 0.69, { spatial_scope: 'district' }),
    row('2026-11-12', 0.71, { spatial_scope: 'district' }),
    row('2026-12-01', 0.50, { spatial_scope: 'district' }),
  ], 'subcounty', now);
  assert.equal(wrongScope.status, 'insufficient_data');
  assert.equal(wrongScope.latestQualityApprovedObservation, null);
});

test('does not assess unverified locations', () => {
  const result = assessSatelliteCropIntelligence([
    row('2026-10-20', 0.70), row('2026-11-01', 0.69),
    row('2026-11-12', 0.71), row('2026-12-01', 0.50),
  ], null, now);
  assert.equal(result.status, 'unavailable');
});

test('excludes observations above the collector cloud threshold', () => {
  const result = assessSatelliteCropIntelligence([
    row('2026-10-20', 0.70), row('2026-11-01', 0.69),
    row('2026-11-12', 0.71), row('2026-12-01', 0.30, { cloud_percent: 35 }),
  ], 'subcounty', now);
  assert.equal(result.status, 'insufficient_data');
  assert.equal(result.observationsUsed, 3);
  assert.equal(result.latestQualityApprovedObservation?.observationDate, '2026-11-12');
});

test('rejects observations with missing cloud-quality metadata', () => {
  const result = assessSatelliteCropIntelligence([
    row('2026-10-20', 0.70), row('2026-11-01', 0.69),
    row('2026-11-12', 0.71), row('2026-12-01', 0.30, { cloud_percent: null }),
  ], 'subcounty', now);
  assert.equal(result.status, 'insufficient_data');
  assert.equal(result.observationsUsed, 3);
  assert.equal(result.latestQualityApprovedObservation?.observationDate, '2026-11-12');
});


test('accepts NASA HLS-VI pixels when the product quality mask is applied and scene cloud percent is unavailable', () => {
  const hls = (date: string, value: number) => row(date, value, {
    source: 'NASA AppEEARS HLS Vegetation Indices',
    cloud_percent: null,
    spatial_resolution_m: 30,
    valid_pixel_percent: 94,
    sample_count: 42000,
  });
  const result = assessSatelliteCropIntelligence([
    hls('2026-10-20', 0.62),
    hls('2026-11-01', 0.63),
    hls('2026-11-12', 0.64),
    hls('2026-12-01', 0.65),
  ], 'subcounty', now);
  assert.equal(result.status, 'stable');
  assert.equal(result.observationsUsed, 4);
  assert.equal(result.latestQualityApprovedObservation?.cloudPercent, null);
  assert.equal(result.latestQualityApprovedObservation?.validPixelPercent, 94);
});
