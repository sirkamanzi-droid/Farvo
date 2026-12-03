export type CarePlanFeedbackOutcome = 'improved' | 'unchanged' | 'worsened' | 'unsure';

export type CarePlanFollowUp = {
  id: string;
  crop: string;
  issue: string;
  startedAt: string | null;
  reviewDueAt: string;
  latestOutcome: CarePlanFeedbackOutcome | null;
  latestFeedbackAt: string | null;
};

const validOutcomes = new Set<CarePlanFeedbackOutcome>(['improved', 'unchanged', 'worsened', 'unsure']);

export function buildCarePlanFollowUps(
  carePlans: Record<string, any>[],
  farmEvents: Record<string, any>[],
  now = Date.now(),
): CarePlanFollowUp[] {
  const latestByPlan = new Map<string, { outcome: CarePlanFeedbackOutcome; at: string | null }>();
  for (const event of farmEvents) {
    if (event.event_type !== 'follow_up' || event.source !== 'farmer') continue;
    const payload = event.payload && typeof event.payload === 'object' && !Array.isArray(event.payload)
      ? event.payload as Record<string, unknown> : {};
    if (payload.kind !== 'farm_guidance_feedback' || typeof payload.care_plan_id !== 'string') continue;
    if (!validOutcomes.has(payload.outcome as CarePlanFeedbackOutcome)) continue;
    const at = typeof event.occurred_at === 'string' ? event.occurred_at : null;
    const previous = latestByPlan.get(payload.care_plan_id);
    if (!previous || String(at || '') > String(previous.at || '')) {
      latestByPlan.set(payload.care_plan_id, { outcome: payload.outcome as CarePlanFeedbackOutcome, at });
    }
  }

  return carePlans.flatMap(plan => {
    const id = typeof plan.id === 'string' ? plan.id : '';
    const dueAt = typeof plan.next_review_at === 'string' ? plan.next_review_at : '';
    const status = String(plan.status || '').toLowerCase();
    if (!id || !dueAt || !Number.isFinite(Date.parse(dueAt)) || Date.parse(dueAt) > now) return [];
    if (['completed', 'complete', 'resolved', 'cancelled', 'canceled'].includes(status)) return [];
    const latest = latestByPlan.get(id);
    return [{
      id,
      crop: typeof plan.crop_name === 'string' ? plan.crop_name : 'Your crop',
      issue: typeof plan.issue_name === 'string' ? plan.issue_name : 'Crop care plan',
      startedAt: typeof plan.started_at === 'string' ? plan.started_at : null,
      reviewDueAt: dueAt,
      latestOutcome: latest?.outcome ?? null,
      latestFeedbackAt: latest?.at ?? null,
    }];
  }).sort((a, b) => Date.parse(a.reviewDueAt) - Date.parse(b.reviewDueAt)).slice(0, 3);
}
