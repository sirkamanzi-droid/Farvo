import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFarmMemoryTimeline } from './farmMemory.js';

test('builds a recent farm memory timeline with crop and linked-record context', () => {
  const memory = buildFarmMemoryTimeline([
    { id: 'old', event_type: 'advice_given', occurred_at: '2026-01-01T00:00:00Z', payload: { crop_name: 'maize' } },
    { id: 'new', event_type: 'disease_detection', source: 'farmer', occurred_at: '2026-02-01T00:00:00Z', related_event_id: 'care-1', source_record_type: 'crop_care_plans', source_record_id: 'care-1', source_record_content: 'Check the underside of the leaves and report back.', source_record_role: 'assistant', payload: { crop_id: 'maize', crop_name: 'Maize', outcome: 'possible_issue', confidence_score: 0.7, observations: 'Leaf spots' } },
  ]);
  assert.equal(memory.totalReturned, 2);
  assert.equal(memory.timeline[0].id, 'new');
  assert.equal(memory.timeline[0].cropId, 'maize');
  assert.equal(memory.timeline[0].relatedEventId, 'care-1');
  assert.equal(memory.timeline[0].sourceRecord.role, 'assistant');
  assert.equal(memory.timeline[0].linkedMessage, 'Check the underside of the leaves and report back.');
  assert.equal(memory.timeline[0].details.observations, 'Leaf spots');
});

test('drops unsafe object payloads and caps the requested history window', () => {
  const events = Array.from({ length: 120 }, (_, index) => ({
    id: String(index), event_type: 'farmer_reply', occurred_at: new Date(index * 1000).toISOString(),
    payload: { answer: '  Farmer response  ', secret: 'must not be copied', arbitrary: { nested: true } },
  }));
  const memory = buildFarmMemoryTimeline(events, 500);
  assert.equal(memory.totalReturned, 100);
  assert.equal(memory.timeline[0].details.answer, 'Farmer response');
  assert.equal('secret' in memory.timeline[0].details, false);
});

test('retains registered crop and livestock snapshots in farm memory', () => {
  const memory = buildFarmMemoryTimeline([{
    id: 'baseline', event_type: 'crop_update', source: 'farmer',
    occurred_at: '2026-12-13T08:00:00Z',
    payload: {
      action: 'farm_registration',
      crop_names: ['Maize', 'Beans', 'Coffee'],
      livestock_species: ['Cattle', 'Poultry'],
      change_summary: 'Initial registered farm records.',
    },
  }]);
  assert.equal(memory.timeline[0].details.crop_names, 'Maize, Beans, Coffee');
  assert.equal(memory.timeline[0].details.livestock_species, 'Cattle, Poultry');
  assert.equal(memory.timeline[0].details.change_summary, 'Initial registered farm records.');
});


test('preserves a compact crop and livestock history snapshot without copying arbitrary fields', () => {
  const memory = buildFarmMemoryTimeline([{
    id: 'snapshot', event_type: 'crop_update', source: 'farmer',
    occurred_at: '2026-12-13T09:00:00Z',
    payload: {
      crop_details_summary: 'Maize; variety Longe 5; planted 2026-10-01; stage vegetative',
      livestock_summary: 'Cattle; count 3; purpose dairy; vaccinated this year: yes; vaccination details: FMD booster',
      private_note: 'must not be copied',
    },
  }]);
  assert.match(String(memory.timeline[0].details.crop_details_summary), /Longe 5/);
  assert.match(String(memory.timeline[0].details.livestock_summary), /count 3/);
  assert.match(String(memory.timeline[0].details.livestock_summary), /vaccinated this year: yes/);
  assert.match(String(memory.timeline[0].details.livestock_summary), /FMD booster/);
  assert.equal('private_note' in memory.timeline[0].details, false);
});
