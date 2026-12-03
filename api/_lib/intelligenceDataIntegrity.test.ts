import assert from 'node:assert/strict';
import test from 'node:test';
import { assessFarmDataIntegrity } from './intelligenceDataIntegrity.js';

const now = Date.parse('2026-12-03T12:00:00Z');

test('flags impossible and future planting dates without treating unknown dates as errors', () => {
  const issues = assessFarmDataIntegrity({ id: 'farm-1' }, [
    { id: 'bad', crop_name: 'Maize', planting_date: '2026-02-30' },
    { id: 'future', crop_name: 'Beans', planting_date: '2026-12-10' },
    { id: 'unknown', crop_name: 'Coffee', planting_date: null },
  ], [], now);
  assert.ok(issues.some(issue => issue.id === 'crop-date-invalid-bad'));
  assert.ok(issues.some(issue => issue.id === 'crop-date-future-future'));
  assert.ok(!issues.some(issue => issue.id.includes('unknown')));
});

test('flags duplicate active crops and invalid area values', () => {
  const issues = assessFarmDataIntegrity({ id: 'farm-2', farm_size_value: -2 }, [
    { id: 'a', crop_name: 'Maize', area_value: -1, area_share_percent: 120 },
    { id: 'b', crop_name: ' maize ', area_value: 2 },
  ], [], now);
  assert.ok(issues.some(issue => issue.id === 'farm-size-invalid'));
  assert.ok(issues.some(issue => issue.id.startsWith('crop-duplicate-')));
  assert.ok(issues.some(issue => issue.id === 'crop-area-invalid-a'));
  assert.ok(issues.some(issue => issue.id === 'crop-share-invalid-a'));
});

test('flags invalid soil pH and future or malformed assessment timestamps', () => {
  const issues = assessFarmDataIntegrity({ id: 'farm-3' }, [], [
    { id: 'bad-ph', measured_ph: 15, created_at: '2026-12-01T00:00:00Z' },
    { id: 'bad-time', measured_ph: 6.5, created_at: 'not-a-date' },
    { id: 'future', measured_ph: null, created_at: '2026-12-04T00:00:00Z' },
  ], now);
  assert.ok(issues.some(issue => issue.id === 'soil-ph-invalid-bad-ph'));
  assert.ok(issues.some(issue => issue.id === 'soil-date-invalid-bad-time'));
  assert.ok(issues.some(issue => issue.id === 'soil-date-future-future'));
});

test('accepts valid zero values and ordinary records', () => {
  const issues = assessFarmDataIntegrity({ id: 'farm-4', farm_size_value: 0 }, [
    { id: 'crop-1', crop_name: 'Beans', planting_date: '2026-10-01', area_value: 0, area_share_percent: 0 },
  ], [{ id: 'soil-1', measured_ph: 7, created_at: '2026-12-01T00:00:00Z' }], now);
  assert.deepEqual(issues, []);
});
