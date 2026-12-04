import { supabase } from './supabase';

export type FarmEventType =
  | 'disease_detection'
  | 'advice'
  | 'alert'
  | 'farmer_reply'
  | 'weather_action'
  | 'soil_assessment'
  | 'crop_update'
  | 'livestock_update'
  | 'follow_up'
  | 'questionnaire_answer'
  | 'vigour_reading';

export type FarmEventSource = 'farmer' | 'kato' | 'system' | 'agronomist' | 'external_service';

type RecordFarmEventInput = {
  userId: string;
  farmId: string;
  plotId?: string | null;
  eventType: FarmEventType;
  source: FarmEventSource;
  sourceRecordType?: string;
  sourceRecordId?: string | null;
  relatedEventId?: string | null;
  occurredAt?: string;
  payload?: Record<string, unknown>;
  idempotencyKey?: string;
};

/**
 * Writes a small, privacy-conscious event to the farmer's append-only timeline.
 * Event logging is best-effort: it must never block the farmer's main action.
 */
export async function recordFarmEvent(input: RecordFarmEventInput): Promise<string | null> {
  if (!input.userId || !input.farmId) return null;

  const payload = input.payload || {};
  let encoded = '';
  try {
    encoded = JSON.stringify(payload);
  } catch {
    console.warn('Farm event skipped because its payload was not serialisable.');
    return null;
  }
  if (encoded.length > 12000) {
    console.warn('Farm event skipped because its payload exceeded the client safety limit.');
    return null;
  }

  try {
    const { data, error } = await supabase.from('farm_events').insert({
    user_id: input.userId,
    farm_id: input.farmId,
    plot_id: input.plotId || null,
    event_type: input.eventType,
    source: input.source,
    source_record_type: input.sourceRecordType || null,
    source_record_id: input.sourceRecordId || null,
    related_event_id: input.relatedEventId || null,
    occurred_at: input.occurredAt || new Date().toISOString(),
    idempotency_key: input.idempotencyKey || `farm-event:${crypto.randomUUID()}`,
    payload,
  }).select('id').single();

    if (error) {
      console.error('Could not add an item to farm history:', error.message);
      return null;
    }
    return typeof data?.id === 'string' ? data.id : null;
  } catch (error) {
    console.error('Farm history is temporarily unavailable:', error instanceof Error ? error.message : 'Unknown error');
    return null;
  }
}
