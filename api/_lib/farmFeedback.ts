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


export type GuidanceQualitySignal = {
  crop: string;
  issue: string;
  distinctFarmers: number;
  carePlansReviewed: number;
  usableReports: number;
  improved: number;
  unchanged: number;
  worsened: number;
  unsure: number;
  positiveRate: number | null;
  concernRate: number | null;
  evidenceLevel: 'insufficient' | 'early_signal' | 'review_recommended';
  interpretation: string;
};

export function buildGuidanceQualitySignals(
  reports: Record<string, any>[],
  minimumFarmers = 5,
): GuidanceQualitySignal[] {
  const valid = new Set<CarePlanFeedbackOutcome>(['improved', 'unchanged', 'worsened', 'unsure']);
  const latestByPlan = new Map<string, Record<string, any>>();
  for (const report of reports) {
    const payload = report.payload && typeof report.payload === 'object' && !Array.isArray(report.payload)
      ? report.payload as Record<string, unknown> : {};
    if (report.event_type !== 'follow_up' || report.source !== 'farmer') continue;
    if (payload.kind !== 'farm_guidance_feedback' || !valid.has(payload.outcome as CarePlanFeedbackOutcome)) continue;
    if (typeof payload.care_plan_id !== 'string' || !payload.care_plan_id) continue;
    const previous = latestByPlan.get(payload.care_plan_id);
    const at = typeof report.occurred_at === 'string' ? report.occurred_at : '';
    const previousAt = typeof previous?.occurred_at === 'string' ? previous.occurred_at : '';
    if (!previous || at > previousAt) latestByPlan.set(payload.care_plan_id, report);
  }

  const groups = new Map<string, { crop: string; issue: string; farmers: Set<string>; counts: Record<CarePlanFeedbackOutcome, number>; plans: Set<string>; latestByFarmer: Map<string, { at: string; outcome: CarePlanFeedbackOutcome }> }>();
  for (const report of latestByPlan.values()) {
    const payload = report.payload as Record<string, unknown>;
    const crop = typeof payload.crop === 'string' && payload.crop.trim() ? payload.crop.trim() : 'Unspecified crop';
    const issue = typeof payload.issue === 'string' && payload.issue.trim() ? payload.issue.trim() : 'Unspecified issue';
    const key = crop.toLocaleLowerCase() + '::' + issue.toLocaleLowerCase();
    let group = groups.get(key);
    if (!group) {
      group = { crop, issue, farmers: new Set<string>(), counts: { improved: 0, unchanged: 0, worsened: 0, unsure: 0 }, plans: new Set<string>(), latestByFarmer: new Map() };
      groups.set(key, group);
    }
    const farmerId = typeof report.user_id === 'string' ? report.user_id : '';
    const planId = typeof payload.care_plan_id === 'string' ? payload.care_plan_id : '';
    if (planId) group.plans.add(planId);
    if (!farmerId) continue;
    group.farmers.add(farmerId);
    const at = typeof report.occurred_at === 'string' ? report.occurred_at : '';
    const previous = group.latestByFarmer.get(farmerId);
    if (!previous || at > previous.at) group.latestByFarmer.set(farmerId, { at, outcome: payload.outcome as CarePlanFeedbackOutcome });
  }
  for (const group of groups.values()) {
    for (const report of group.latestByFarmer.values()) group.counts[report.outcome] += 1;
  }

  return [...groups.values()].map(group => {
    const { improved, unchanged, worsened, unsure } = group.counts;
    const usableReports = improved + unchanged + worsened;
    const positiveRate = usableReports ? Math.round((improved / usableReports) * 100) : null;
    const concernRate = usableReports ? Math.round((worsened / usableReports) * 100) : null;
    const enoughEvidence = group.farmers.size >= Math.max(5, minimumFarmers);
    const evidenceLevel: GuidanceQualitySignal['evidenceLevel'] = !enoughEvidence
      ? 'insufficient'
      : (worsened >= 2 && concernRate !== null && concernRate >= 30)
        ? 'review_recommended'
        : 'early_signal';
    const interpretation = !enoughEvidence
      ? 'Not enough distinct farmers to identify a pattern.'
      : evidenceLevel === 'review_recommended'
        ? 'A concerning number of farmers reported worsening. Human agronomy review is recommended.'
        : 'An early farmer-feedback pattern is visible. Continue collecting reports and review the field context.';
    return {
      crop: group.crop, issue: group.issue, distinctFarmers: group.farmers.size,
      carePlansReviewed: group.plans.size, usableReports, improved, unchanged, worsened, unsure,
      positiveRate, concernRate, evidenceLevel, interpretation,
    };
  }).sort((a, b) => {
    const rank = { review_recommended: 0, early_signal: 1, insufficient: 2 };
    return rank[a.evidenceLevel] - rank[b.evidenceLevel] || b.distinctFarmers - a.distinctFarmers;
  });
}
