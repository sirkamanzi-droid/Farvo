import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAgriculturalAssessment } from './agriculturalIntelligence.js';
import { buildFarmDecisionBrief } from './farmDecisionEngine.js';
import { buildCarePlanFollowUps, buildGuidanceQualitySignals } from './farmFeedback.js';
import { applyMonitoringResolutions, buildIntelligenceMonitoring } from './intelligenceMonitoring.js';
import type { FarmContext } from './farmContext.js';

function context(overrides: Partial<FarmContext> = {}): FarmContext {
  return {
    farm: {
      id: 'farm-1', label: 'Home farm', crop: 'Maize', district_name: 'Ntungamo',
      subcounty: 'Rubaare', district_unit_id: 'district:ntungamo', subcounty_unit_id: 'subcounty:ntungamo-rubaare', location_verification_status: 'verified',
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

test('satellite decline is included as a cautious administrative-area signal only', () => {
  const observations = [
    { observation_date: '2026-10-20', index_name: 'NDVI', mean_value: 0.70, valid_pixel_percent: 85, cloud_percent: 10, sample_count: 40, spatial_scope: 'subcounty', source: 'Copernicus Sentinel-2 L2A' },
    { observation_date: '2026-11-01', index_name: 'NDVI', mean_value: 0.69, valid_pixel_percent: 85, cloud_percent: 10, sample_count: 40, spatial_scope: 'subcounty', source: 'Copernicus Sentinel-2 L2A' },
    { observation_date: '2026-11-12', index_name: 'NDVI', mean_value: 0.71, valid_pixel_percent: 85, cloud_percent: 10, sample_count: 40, spatial_scope: 'subcounty', source: 'Copernicus Sentinel-2 L2A' },
    { observation_date: '2026-12-01', index_name: 'NDVI', mean_value: 0.52, valid_pixel_percent: 85, cloud_percent: 10, sample_count: 40, spatial_scope: 'subcounty', source: 'Copernicus Sentinel-2 L2A' },
  ];
  const assessment = buildAgriculturalAssessment(context({ satelliteObservations: observations }), null, null, Date.parse('2026-12-06T12:00:00Z'));
  assert.equal(assessment.satelliteCropIntelligence.status, 'declining');
  assert.ok(assessment.farmSignals.some(signal => signal.id === 'satellite-vegetation-decline'));
  assert.match(assessment.satelliteCropIntelligence.limitation, /individual field/);
});

test('exposes the latest older quality-approved observation as historical context without creating a current trend', () => {
  const observations = [
    { observation_date: '2026-08-24', index_name: 'NDVI', mean_value: 0.23, valid_pixel_percent: 85, cloud_percent: 10, sample_count: 40, spatial_scope: 'subcounty', source: 'Microsoft Planetary Computer Sentinel-2 L2A' },
    { observation_date: '2026-09-08', index_name: 'NDVI', mean_value: 0.43, valid_pixel_percent: 85, cloud_percent: 10, sample_count: 40, spatial_scope: 'subcounty', source: 'Microsoft Planetary Computer Sentinel-2 L2A' },
    { observation_date: '2026-10-23', index_name: 'NDVI', mean_value: 0.40, valid_pixel_percent: 85, cloud_percent: 10, sample_count: 40, spatial_scope: 'subcounty', source: 'Microsoft Planetary Computer Sentinel-2 L2A' },
    { observation_date: '2026-11-29', index_name: 'NDVI', mean_value: 0.42, valid_pixel_percent: 1.3, cloud_percent: 14.31, sample_count: 11950, spatial_scope: 'subcounty', source: 'Microsoft Planetary Computer Sentinel-2 L2A' },
  ];
  const assessment = buildAgriculturalAssessment(context({ satelliteObservations: observations }), null, null, Date.parse('2026-12-06T12:00:00Z'));
  assert.equal(assessment.satelliteCropIntelligence.status, 'insufficient_data');
  assert.equal(assessment.satelliteCropIntelligence.latestObservationAt, null);
  assert.equal(assessment.satelliteCropIntelligence.latestQualityApprovedObservation?.observationDate, '2026-10-23');
  assert.equal(assessment.satelliteCropIntelligence.latestQualityApprovedObservation?.ageDays, 44);
  assert.ok(!assessment.farmSignals.some(signal => signal.id === 'satellite-vegetation-decline'));
});

test('satellite evidence is not used when the administrative location is unverified', () => {
  const observations = [
    { observation_date: '2026-10-20', index_name: 'NDVI', mean_value: 0.70, valid_pixel_percent: 85, cloud_percent: 10, sample_count: 40, spatial_scope: 'district' },
    { observation_date: '2026-11-01', index_name: 'NDVI', mean_value: 0.69, valid_pixel_percent: 85, cloud_percent: 10, sample_count: 40, spatial_scope: 'district' },
    { observation_date: '2026-11-12', index_name: 'NDVI', mean_value: 0.71, valid_pixel_percent: 85, cloud_percent: 10, sample_count: 40, spatial_scope: 'district' },
    { observation_date: '2026-12-01', index_name: 'NDVI', mean_value: 0.50, valid_pixel_percent: 85, cloud_percent: 10, sample_count: 40, spatial_scope: 'district' },
  ];
  const assessment = buildAgriculturalAssessment(context({
    farm: { ...context().farm, location_verification_status: 'location_unverified' },
    satelliteObservations: observations,
  }), null, null, Date.parse('2026-12-06T12:00:00Z'));
  assert.equal(assessment.satelliteCropIntelligence.status, 'unavailable');
  assert.ok(!assessment.farmSignals.some(signal => signal.id === 'satellite-vegetation-decline'));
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


test('decision brief ranks farmer help requests and due crop-care reviews first', () => {
  const assessment = buildAgriculturalAssessment(context({
    farmEvents: [{
      event_type: 'follow_up', source: 'farmer', occurred_at: '2026-12-02T10:00:00Z',
      payload: { kind: 'crop_care_task', crop_name: 'Maize', activity: 'I cannot identify the leaf spots', status: 'needs_help' },
    }],
    cropCarePlans: [{
      crop_name: 'Maize', issue_name: 'Leaf spots', status: 'open',
      next_review_at: '2026-12-01T00:00:00Z',
    }],
    intelligenceItems: [{
      title: 'Regional crop update', summary: 'A verified update for maize farmers.',
      source_name: 'Approved source', published_at: '2026-12-01T00:00:00Z',
      expires_at: '2026-12-10T00:00:00Z', confidence: 0.8,
      evidence_type: 'official_notice', affected_crops: ['maize'],
    }],
  }), null, null, Date.parse('2026-12-02T12:00:00Z'));
  const brief = buildFarmDecisionBrief(assessment);
  assert.equal(brief.priorities[0].id, 'care-review-maize-leaf spots');
  assert.equal(brief.priorities[0].urgency, 'now');
  assert.ok(brief.priorities.some(item => item.id.startsWith('help-request-maize')));
  assert.ok(brief.priorities.some(item => item.id.startsWith('verified-advisory-')));
  assert.equal(brief.priorities.length <= 6, true);
});

test('decision brief turns missing evidence into record-improvement steps, not invented treatments', () => {
  const assessment = buildAgriculturalAssessment(context({
    crops: [{ crop_name: 'Beans', planting_date: null, growth_stage: null }],
    soilAssessments: [],
  }), null, null, Date.parse('2026-12-02T12:00:00Z'));
  const brief = buildFarmDecisionBrief(assessment);
  const soil = brief.priorities.find(item => item.id === 'record-soil-evidence');
  assert.ok(soil);
  assert.match(soil.recommendedAction, /soil assessment|soil test/i);
  assert.ok(!/apply|spray|dose|kg\/acre/i.test(soil.recommendedAction));
  assert.ok(brief.priorities.some(item => item.id === 'refresh-weather-evidence'));
  assert.ok(brief.priorities.some(item => item.id === 'record-planting-date-beans'));
  assert.ok(brief.evidenceNote.includes('not a diagnosis'));
});


test('farmer can mark a decision priority handled and it leaves the active queue', () => {
  const assessment = buildAgriculturalAssessment(context(), null, null, Date.parse('2026-12-02T12:00:00Z'));
  const priorityId = 'refresh-weather-evidence';
  const withResponse = buildAgriculturalAssessment(context({
    farmEvents: [{
      event_type: 'follow_up', source: 'farmer', occurred_at: '2026-12-02T13:00:00Z',
      payload: { kind: 'farm_decision_response', priority_id: priorityId, action: 'handled', priority_title: 'Refresh farm weather information' },
    }],
  }), null, null, Date.parse('2026-12-02T14:00:00Z'));
  assert.ok(assessment.decisionBrief.priorities.some(item => item.id === priorityId));
  assert.ok(!withResponse.decisionBrief.priorities.some(item => item.id === priorityId));
});

test('farmer request for help becomes a visible follow-up priority', () => {
  const priorityId = 'record-soil-evidence';
  const assessment = buildAgriculturalAssessment(context({
    farmEvents: [{
      event_type: 'follow_up', source: 'farmer', occurred_at: '2026-12-02T13:00:00Z',
      payload: { kind: 'farm_decision_response', priority_id: priorityId, action: 'needs_help', priority_title: 'Add soil evidence before choosing soil inputs', crop: 'Maize' },
    }],
  }), null, null, Date.parse('2026-12-02T14:00:00Z'));
  assert.ok(!assessment.decisionBrief.priorities.some(item => item.id === priorityId));
  const help = assessment.decisionBrief.priorities.find(item => item.id === `farmer-help-${priorityId}`);
  assert.ok(help);
  assert.equal(help.urgency, 'now');
  assert.match(help.title, /You requested help/);
});


test('guidance feedback queue asks only for due active plans and preserves farmer-reported outcomes', () => {
  const now = Date.parse('2026-12-03T12:00:00Z');
  const plans = [
    { id: 'due-1', crop_name: 'Maize', issue_name: 'Leaf spots', status: 'open', next_review_at: '2026-12-02T00:00:00Z' },
    { id: 'future', crop_name: 'Beans', issue_name: 'Aphids', status: 'open', next_review_at: '2026-12-08T00:00:00Z' },
    { id: 'done', crop_name: 'Coffee', issue_name: 'Rust', status: 'resolved', next_review_at: '2026-12-01T00:00:00Z' },
  ];
  const events = [
    { event_type: 'follow_up', source: 'farmer', occurred_at: '2026-12-03T10:00:00Z', payload: { kind: 'farm_guidance_feedback', care_plan_id: 'due-1', outcome: 'improved' } },
    { event_type: 'follow_up', source: 'farmer', occurred_at: '2026-12-03T11:00:00Z', payload: { kind: 'farm_guidance_feedback', care_plan_id: 'due-1', outcome: 'worsened' } },
    { event_type: 'follow_up', source: 'kato', occurred_at: '2026-12-03T11:30:00Z', payload: { kind: 'farm_guidance_feedback', care_plan_id: 'due-1', outcome: 'improved' } },
  ];
  const queue = buildCarePlanFollowUps(plans, events, now);
  assert.equal(queue.length, 1);
  assert.equal(queue[0].id, 'due-1');
  assert.equal(queue[0].latestOutcome, 'worsened');
  assert.equal(queue[0].latestFeedbackAt, '2026-12-03T11:00:00Z');
});

test('guidance feedback ignores invalid outcomes and completed plans', () => {
  const queue = buildCarePlanFollowUps([
    { id: 'done', status: 'completed', next_review_at: '2026-12-01T00:00:00Z' },
    { id: 'active', status: 'active', next_review_at: '2026-12-01T00:00:00Z' },
  ], [
    { event_type: 'follow_up', source: 'farmer', occurred_at: '2026-12-03T11:00:00Z', payload: { kind: 'farm_guidance_feedback', care_plan_id: 'active', outcome: 'made-up' } },
  ], Date.parse('2026-12-03T12:00:00Z'));
  assert.equal(queue.length, 1);
  assert.equal(queue[0].latestOutcome, null);
});


test('quality signals wait for five distinct farmers and deduplicate repeat care plans', () => {
  const reports = [
    { id: '1', user_id: 'farmer-1', event_type: 'follow_up', source: 'farmer', occurred_at: '2026-12-01T10:00:00Z', payload: { kind: 'farm_guidance_feedback', care_plan_id: 'p1', crop: 'Maize', issue: 'Leaf spots', outcome: 'improved' } },
    { id: '2', user_id: 'farmer-1', event_type: 'follow_up', source: 'farmer', occurred_at: '2026-12-02T10:00:00Z', payload: { kind: 'farm_guidance_feedback', care_plan_id: 'p2', crop: 'Maize', issue: 'Leaf spots', outcome: 'worsened' } },
    { id: '3', user_id: 'farmer-2', event_type: 'follow_up', source: 'farmer', occurred_at: '2026-12-02T10:00:00Z', payload: { kind: 'farm_guidance_feedback', care_plan_id: 'p3', crop: 'Maize', issue: 'Leaf spots', outcome: 'improved' } },
    { id: '4', user_id: 'farmer-3', event_type: 'follow_up', source: 'farmer', occurred_at: '2026-12-02T10:00:00Z', payload: { kind: 'farm_guidance_feedback', care_plan_id: 'p4', crop: 'Maize', issue: 'Leaf spots', outcome: 'unchanged' } },
    { id: '5', user_id: 'farmer-4', event_type: 'follow_up', source: 'farmer', occurred_at: '2026-12-02T10:00:00Z', payload: { kind: 'farm_guidance_feedback', care_plan_id: 'p5', crop: 'Maize', issue: 'Leaf spots', outcome: 'unsure' } },
  ];
  const signal = buildGuidanceQualitySignals(reports)[0];
  assert.equal(signal.distinctFarmers, 4);
  assert.equal(signal.carePlansReviewed, 5);
  assert.equal(signal.worsened, 1);
  assert.equal(signal.improved, 1);
  assert.equal(signal.evidenceLevel, 'insufficient');
});

test('quality signals recommend human review only after enough distinct farmers report worsening', () => {
  const outcomes = ['worsened', 'worsened', 'improved', 'unchanged', 'improved'];
  const reports = outcomes.map((outcome, index) => ({
    id: String(index), user_id: 'farmer-' + index, event_type: 'follow_up', source: 'farmer',
    occurred_at: '2026-12-02T10:00:00Z',
    payload: { kind: 'farm_guidance_feedback', care_plan_id: 'plan-' + index, crop: 'Beans', issue: 'Aphids', outcome },
  }));
  const signal = buildGuidanceQualitySignals(reports)[0];
  assert.equal(signal.distinctFarmers, 5);
  assert.equal(signal.usableReports, 5);
  assert.equal(signal.concernRate, 40);
  assert.equal(signal.evidenceLevel, 'review_recommended');
  assert.match(signal.interpretation, /human agronomy review/i);
});

test('quality signals exclude unsure reports from outcome percentages', () => {
  const reports = ['improved', 'unsure', 'unsure', 'unsure', 'unsure'].map((outcome, index) => ({
    id: String(index), user_id: 'farmer-' + index, event_type: 'follow_up', source: 'farmer',
    occurred_at: '2026-12-02T10:00:00Z',
    payload: { kind: 'farm_guidance_feedback', care_plan_id: 'plan-' + index, crop: 'Coffee', issue: 'Rust', outcome },
  }));
  const signal = buildGuidanceQualitySignals(reports)[0];
  assert.equal(signal.positiveRate, 100);
  assert.equal(signal.concernRate, 0);
  assert.equal(signal.usableReports, 1);
  assert.equal(signal.unsure, 4);
});

test('intelligence monitoring flags evidence gaps without labelling them as farm risks', () => {
  const now = Date.parse('2026-12-03T12:00:00Z');
  const result = buildIntelligenceMonitoring([{ id: 'farm-1', label: 'Home farm', district_name: 'Ntungamo', subcounty: 'Rubaare', location_verification_status: 'location_unverified' }], [{ id: 'crop-1', farm_id: 'farm-1', crop_name: 'Maize', planting_date: null, growth_stage: null }], [], [], now);
  assert.ok(result.signals.some(signal => signal.title === 'Farm location needs confirmation'));
  assert.ok(result.signals.some(signal => signal.title === 'Planting date missing: Maize'));
  assert.ok(result.signals.some(signal => signal.title === 'Growth stage not confirmed: Maize'));
  assert.ok(result.signals.some(signal => signal.title === 'No soil assessment saved'));
  assert.equal(result.counts.farmsReviewed, 1);
  assert.equal(result.counts.dataGaps, 4);
  assert.ok(result.signals.every(signal => !/disease|yield loss|crop failure/i.test(signal.title + ' ' + signal.detail)));
});

test('intelligence monitoring detects overdue reviews and soil evidence older than 180 days', () => {
  const now = Date.parse('2026-12-03T12:00:00Z');
  const result = buildIntelligenceMonitoring([{ id: 'farm-2', label: 'Second farm', location_verification_status: 'verified' }], [{ id: 'crop-2', farm_id: 'farm-2', crop_name: 'Beans', planting_date: '2026-10-01', growth_stage: 'flowering' }], [{ farm_id: 'farm-2', created_at: '2026-04-01T00:00:00Z' }], [{ id: 'plan-2', farm_id: 'farm-2', crop_name: 'Beans', issue_name: 'Leaf spots', status: 'open', next_review_at: '2026-12-01T00:00:00Z' }], now);
  assert.ok(result.signals.some(signal => signal.category === 'stale_evidence'));
  assert.ok(result.signals.some(signal => signal.category === 'follow_up' && signal.severity === 'attention'));
  assert.equal(result.counts.farmsNeedingAttention, 1);
});

test('intelligence monitoring ignores future and closed care-plan reviews', () => {
  const result = buildIntelligenceMonitoring([{ id: 'farm-3', location_verification_status: 'verified' }], [], [], [{ id: 'future', farm_id: 'farm-3', status: 'open', next_review_at: '2026-12-10T00:00:00Z' }, { id: 'done', farm_id: 'farm-3', status: 'resolved', next_review_at: '2026-12-01T00:00:00Z' }], Date.parse('2026-12-03T12:00:00Z'));
  assert.equal(result.counts.followUps, 0);
  assert.equal(result.counts.farmsNeedingAttention, 0);
});
test('monitoring resolution history uses the latest admin action and preserves its note', () => {
  const base = buildIntelligenceMonitoring(
    [{ id: 'farm-4', label: 'Test farm', location_verification_status: 'verified' }],
    [], [], [], Date.parse('2026-12-03T12:00:00Z'),
  ).signals;
  const signal = base[0];
  const resolved = applyMonitoringResolutions(base, [
    { target_id: signal.id, action: 'resolved_intelligence_monitoring_signal', created_at: '2026-12-03T11:00:00Z', details: { note: 'Farmer confirmed crop records.' } },
    { target_id: signal.id, action: 'reopened_intelligence_monitoring_signal', created_at: '2026-12-03T10:00:00Z', details: { note: 'Earlier note.' } },
  ]);
  assert.equal(resolved[0].resolutionStatus, 'resolved');
  assert.equal(resolved[0].resolutionNote, 'Farmer confirmed crop records.');
  const reopened = applyMonitoringResolutions(base, [
    { target_id: signal.id, action: 'reopened_intelligence_monitoring_signal', created_at: '2026-12-03T12:00:00Z', details: { note: 'Still needs checking.' } },
    { target_id: signal.id, action: 'resolved_intelligence_monitoring_signal', created_at: '2026-12-03T11:00:00Z', details: { note: 'Resolved before.' } },
  ]);
  assert.equal(reopened[0].resolutionStatus, 'open');
  assert.equal(reopened[0].resolvedAt, null);
});
