import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAgriculturalAssessment } from './agriculturalIntelligence.js';
import type { FarmContext } from './farmContext.js';

function context(overrides: Partial<FarmContext> = {}): FarmContext {
  return {
    farm: {
      id: 'farm-1', label: 'Home farm', crop: 'Maize', district_name: 'Ntungamo',
      subcounty: 'Rubaare', location_verification_status: 'verified',
      location_source: 'administrative_area', farm_size_value: 2.5,
    },
    profile: null, plots: [], farmEvents: [], livestock: [],
    crops: [{
      crop_name: 'Maize', variety: null, planting_date: '2026-10-01',
      planting_date_type: 'actual', growth_stage: null, area_value: null,
      area_unit: null, area_share_percent: null, fertiliser_manure_applied: null,
    }],
    soilAssessments: [], cropCarePlans: [], satelliteObservations: [], intelligenceItems: [],
    ...overrides,
  };
}

test('assessment is farm-level and never invents crop growth stage', () => {
  const assessment = buildAgriculturalAssessment(context(), null, null, Date.parse('2026-12-02T12:00:00Z'));
  assert.equal(assessment.farmId, 'farm-1');
  assert.equal(assessment.farmSizeAcres, 2.5);
  assert.equal(assessment.location.scope, 'subcounty');
  assert.equal(assessment.farmCrops[0].crop, 'Maize');
  assert.equal(assessment.farmCrops[0].daysSincePlanting, 62);
  assert.equal(assessment.farmCrops[0].farmerRecordedGrowthStage, null);
  assert.ok(assessment.farmSignals.some(signal => signal.id === 'growth-stage-unconfirmed-maize'));
  assert.equal(assessment.selectedPlotId, null);
  assert.ok(!('plots' in assessment));
  assert.ok(!('satelliteObservations' in assessment));
});

test('unverified location is restricted to district scope', () => {
  const assessment = buildAgriculturalAssessment(context({
    farm: { ...context().farm, location_verification_status: 'location_unverified' },
  }), null);
  assert.equal(assessment.location.scope, 'unconfirmed');
  assert.ok(assessment.farmSignals.some(signal => signal.id === 'farm-location-needs-confirmation'));
});

test('missing planting dates and soil records are surfaced as limitations', () => {
  const base = context();
  const assessment = buildAgriculturalAssessment({
    ...base,
    crops: [{ crop_name: 'Beans', planting_date: null, growth_stage: null }],
  }, null);
  assert.ok(assessment.farmSignals.some(signal => signal.id === 'planting-date-missing-beans'));
  assert.ok(assessment.farmSignals.some(signal => signal.id === 'soil-assessment-missing'));
  assert.ok(assessment.limitations.some(item => item.includes('planting date')));
  assert.ok(assessment.limitations.some(item => item.includes('soil assessments')));
});

test('due care reviews and weather evidence produce farm-level signals', () => {
  const assessment = buildAgriculturalAssessment(context({
    cropCarePlans: [{
      crop_name: 'Maize', issue_name: 'Leaf spots', status: 'open',
      next_review_at: '2026-12-01T00:00:00Z',
    }],
  }), {
    current: { temperature: 36, relativeHumidity: 88, time: '2026-12-02T11:00:00Z' },
    daily: [{ precipitation: 60, date: '2026-12-03' }],
  }, null, Date.parse('2026-12-02T12:00:00Z'));
  assert.ok(assessment.farmSignals.some(signal => signal.id === 'crop-care-review-due'));
  assert.ok(assessment.farmSignals.some(signal => signal.id === 'high-temperature-watch'));
  assert.ok(assessment.farmSignals.some(signal => signal.id === 'high-humidity-watch'));
  assert.ok(assessment.farmSignals.some(signal => signal.id === 'high-forecast-rainfall'));
});


test('farmer crop-care task updates are included in recent farm activity', () => {
  const assessment = buildAgriculturalAssessment(context({
    farmEvents: [{
      event_type: 'follow_up', source: 'farmer', occurred_at: '2026-12-02T10:00:00Z',
      payload: { kind: 'crop_care_task', crop_name: 'Maize', activity: 'Inspect leaves for damage', status: 'completed' },
    }],
  }), null, null, Date.parse('2026-12-02T12:00:00Z'));
  assert.equal(assessment.recentActivity[0].type, 'crop care task');
  assert.equal(assessment.recentActivity[0].crop, 'Maize');
  assert.equal(assessment.recentActivity[0].details, 'Inspect leaves for damage');
  assert.equal(assessment.recentActivity[0].status, 'completed');
});
