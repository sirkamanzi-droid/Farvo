export type FarmMemoryEvent = {
  id?: string;
  event_type?: string;
  source?: string | null;
  occurred_at?: string | null;
  payload?: unknown;
  related_event_id?: string | null;
  source_record_type?: string | null;
  source_record_id?: string | null;
  source_record_content?: string | null;
  source_record_role?: string | null;
};

const detailKeys = [
  'crop_id', 'crop_name', 'outcome', 'disease_name', 'simple_disease_name',
  'health_status', 'issue_name', 'advice', 'recommendation', 'reply',
  'question_code', 'action', 'kind', 'care_plan_id', 'diagnosis_status', 'priority_title', 'evidence_type',
  'confidence_score', 'message_length', 'skipped', 'answer', 'observations', 'area_share_percent', 'animal_count', 'species',
  'status', 'reason', 'district_name', 'variety', 'planting_date', 'growth_stage', 'input_source', 'fertiliser_manure_applied',
  'crop_names', 'livestock_species', 'crop_details_summary', 'livestock_summary', 'change_summary',
] as const;

function cleanText(value: unknown, limit = 700): string | null {
  if (typeof value !== 'string') return null;
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned ? cleaned.slice(0, limit) : null;
}

/** Converts stored events into a small, safe, chronological farm-memory record. */
export function buildFarmMemoryTimeline(events: FarmMemoryEvent[], limit = 40) {
  const ordered = [...events]
    .filter(event => typeof event.event_type === 'string' && event.event_type.trim())
    .sort((a, b) => String(b.occurred_at || '').localeCompare(String(a.occurred_at || '')))
    .slice(0, Math.max(1, Math.min(100, limit)));

  const timeline = ordered.map(event => {
    const payload = event.payload && typeof event.payload === 'object' && !Array.isArray(event.payload)
      ? event.payload as Record<string, unknown> : {};
    const details: Record<string, string | number | boolean> = {};
    for (const key of detailKeys) {
      const value = payload[key];
      if (typeof value === 'string') {
        const cleaned = cleanText(value, key === 'answer' || key === 'observations' || key === 'advice' || key === 'recommendation' || key === 'reply' || key === 'change_summary' || key === 'crop_details_summary' || key === 'livestock_summary' ? 1800 : 240);
        if (cleaned) details[key] = cleaned;
      } else if (Array.isArray(value) && value.every(item => typeof item === 'string')) {
        const cleaned = cleanText(value.slice(0, 12).join(', '), 400);
        if (cleaned) details[key] = cleaned;
      } else if (typeof value === 'number' && Number.isFinite(value)) details[key] = value;
      else if (typeof value === 'boolean') details[key] = value;
    }
    return {
      id: cleanText(event.id, 100),
      eventType: cleanText(event.event_type, 80) || 'unknown',
      source: cleanText(event.source, 40),
      occurredAt: cleanText(event.occurred_at, 50),
      relatedEventId: cleanText(event.related_event_id, 100),
      sourceRecord: event.source_record_type || event.source_record_id
        ? { type: cleanText(event.source_record_type, 80), id: cleanText(event.source_record_id, 100), role: cleanText(event.source_record_role, 20) }
        : null,
      linkedMessage: cleanText(event.source_record_content, 900),
      cropId: cleanText(payload.crop_id, 100),
      cropName: cleanText(payload.crop_name, 120),
      details,
    };
  });

  return {
    totalReturned: timeline.length,
    eventTypes: [...new Set(timeline.map(event => event.eventType))],
    timeline,
  };
}
