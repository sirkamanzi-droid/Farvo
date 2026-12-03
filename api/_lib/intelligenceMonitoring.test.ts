import assert from 'node:assert/strict';
import test from 'node:test';
import { buildIntelligenceMonitoring } from './intelligenceMonitoring.js';

test('admin monitoring surfaces invalid farm, crop and soil evidence as data-integrity gaps', () => {
  const result = buildIntelligenceMonitoring(
    [{ id: 'farm-1', label: 'Test farm', farm_size_value: -3, location_verification_status: 'verified' }],
    [
      { id: 'crop-1', farm_id: 'farm-1', crop_name: 'Maize', planting_date: '2026-02-30', area_value: -1, area_share_percent: 120 },
      { id: 'crop-2', farm_id: 'farm-1', crop_name: ' maize ', planting_date: '2026-10-01', area_value: 1 },
    ],
    [{ id: 'soil-1', farm_id: 'farm-1', measured_ph: 16, created_at: '2026-12-01T00:00:00Z' }],
    [],
    Date.parse('2026-12-03T12:00:00Z'),
  );
  const titles = result.signals.map(signal => signal.title);
  assert.ok(titles.includes('Farm size needs correction'));
  assert.ok(titles.includes('Planting date is invalid'));
  assert.ok(titles.includes('Crop area needs correction'));
  assert.ok(titles.includes('Crop area share is outside the valid range'));
  assert.ok(titles.includes('Possible duplicate crop records'));
  assert.ok(titles.includes('Soil pH value is outside the valid range'));
  assert.ok(result.counts.dataGaps >= 6);
  assert.ok(result.signals.every(signal => signal.category === 'data_gap'));
});

test('valid zero-valued records do not create integrity alerts', () => {
  const result = buildIntelligenceMonitoring(
    [{ id: 'farm-2', farm_size_value: 0, location_verification_status: 'verified' }],
    [{ id: 'crop-3', farm_id: 'farm-2', crop_name: 'Beans', planting_date: '2026-10-01', area_value: 0, area_share_percent: 0 }],
    [{ id: 'soil-2', farm_id: 'farm-2', measured_ph: 7, created_at: '2026-12-01T00:00:00Z' }],
    [],
    Date.parse('2026-12-03T12:00:00Z'),
  );
  assert.ok(!result.signals.some(signal => /needs correction|invalid|outside the valid range|duplicate/i.test(signal.title)));
});
