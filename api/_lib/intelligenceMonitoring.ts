import { assessFarmDataIntegrity } from './intelligenceDataIntegrity.js';

export type MonitoringSignal = {
  id: string;
  farmId: string;
  farm: string;
  district: string | null;
  subcounty: string | null;
  category: 'data_gap' | 'stale_evidence' | 'follow_up';
  severity: 'attention' | 'watch' | 'info';
  title: string;
  detail: string;
  action: string;
  resolutionStatus?: 'open' | 'resolved';
  resolutionNote?: string;
  resolvedAt?: string | null;
};

type Row = Record<string, any>;

const asText = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim() : null;
const ageDays = (value: unknown, now: number): number | null => {
  const parsed = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(parsed) ? Math.max(0, (now - parsed) / 86_400_000) : null;
};
const openStatuses = new Set(['open', 'active', 'in_progress', 'needs_review']);
const closedStatuses = new Set(['completed', 'resolved', 'cancelled', 'canceled']);

export function buildIntelligenceMonitoring(
  farms: Row[],
  crops: Row[],
  soils: Row[],
  carePlans: Row[],
  now = Date.now(),
) {
  const signals: MonitoringSignal[] = [];
  const cropsByFarm = new Map<string, Row[]>();
  const soilsByFarm = new Map<string, Row[]>();
  const plansByFarm = new Map<string, Row[]>();
  const add = (map: Map<string, Row[]>, row: Row) => {
    const key = String(row.farm_id || '');
    if (!key) return;
    map.set(key, [...(map.get(key) || []), row]);
  };
  crops.forEach(row => add(cropsByFarm, row));
  soils.forEach(row => add(soilsByFarm, row));
  carePlans.forEach(row => add(plansByFarm, row));

  const push = (farm: Row, category: MonitoringSignal['category'], severity: MonitoringSignal['severity'], title: string, detail: string, action: string, suffix: string) => {
    signals.push({
      id: String(farm.id) + ':' + suffix,
      farmId: String(farm.id),
      farm: asText(farm.label) || 'Unnamed farm',
      district: asText(farm.district_name),
      subcounty: asText(farm.subcounty),
      category, severity, title, detail, action,
    });
  };

  for (const farm of farms) {
    const farmId = String(farm.id);
    const farmCrops = cropsByFarm.get(farmId) || [];
    const farmSoils = soilsByFarm.get(farmId) || [];
    const farmPlans = plansByFarm.get(farmId) || [];
    const integrityIssues = assessFarmDataIntegrity(farm, farmCrops, farmSoils, now);
    for (const issue of integrityIssues) {
      push(farm, 'data_gap', issue.severity, issue.title,
        issue.detail,
        'Review the saved record with the farmer and correct it at the source before relying on the affected value.',
        'integrity-' + issue.id);
    }
    if (asText(farm.location_verification_status) !== 'verified') {
      push(farm, 'data_gap', 'watch', 'Farm location needs confirmation',
        'The farm location is not marked as verified. Localised intelligence must remain at district scope.',
        'Review the district and sub-county record with the farmer.', 'location');
    }
    if (!farmCrops.length) {
      push(farm, 'data_gap', 'info', 'No active crops recorded',
        'No active crop rows were returned for this farm. Crop-specific intelligence cannot be matched reliably.',
        'Ask the farmer to add the crops currently being grown.', 'crops');
    }
    for (const crop of farmCrops) {
      const cropName = asText(crop.crop_name) || 'Unspecified crop';
      const key = String(crop.id || cropName).replace(/[^a-z0-9-]/gi, '-');
      if (!asText(crop.planting_date)) {
        push(farm, 'data_gap', 'info', 'Planting date missing: ' + cropName,
          'The crop is registered, but its planting date is not recorded. Crop age and date-based guidance remain limited.',
          'Ask the farmer to confirm the planting date, or mark it unknown.', 'planting-' + key);
      }
      if (!asText(crop.growth_stage)) {
        push(farm, 'data_gap', 'info', 'Growth stage not confirmed: ' + cropName,
          'The crop stage has not been confirmed by the farmer. The system must not infer it from planting date alone.',
          'Ask the farmer to select the current observed growth stage.', 'stage-' + key);
      }
    }
    if (!farmSoils.length) {
      push(farm, 'data_gap', 'info', 'No soil assessment saved',
        'There is no saved soil assessment for this farm. Soil-related recommendations have limited evidence.',
        'Invite the farmer to complete a soil assessment or add laboratory results.', 'soil-missing');
    } else {
      const latest = farmSoils.reduce((best, row) => {
        const age = ageDays(row.created_at, now);
        const bestAge = ageDays(best.created_at, now);
        return age !== null && (bestAge === null || age < bestAge) ? row : best;
      }, farmSoils[0]);
      const age = ageDays(latest.created_at, now);
      if (age !== null && age > 180) {
        push(farm, 'stale_evidence', 'watch', 'Soil evidence may be outdated',
          'The latest saved soil assessment is more than 180 days old. This does not mean soil conditions are poor.',
          'Ask whether the assessment still represents the current field before relying on it.', 'soil-stale');
      }
    }
    for (const plan of farmPlans) {
      const status = (asText(plan.status) || 'open').toLowerCase();
      const due = typeof plan.next_review_at === 'string' ? Date.parse(plan.next_review_at) : NaN;
      if (!closedStatuses.has(status) && openStatuses.has(status) && Number.isFinite(due) && due <= now) {
        const crop = asText(plan.crop_name) || 'Crop';
        const issue = asText(plan.issue_name) || 'Recorded issue';
        push(farm, 'follow_up', 'attention', 'Crop-care review overdue: ' + crop,
          issue + ' has reached its saved review date. This is a follow-up task, not proof the crop is worsening.',
          'Review the farmer’s current observations and update the care plan.', 'care-' + String(plan.id || crop));
      }
    }
  }

  const severityRank = { attention: 0, watch: 1, info: 2 };
  signals.sort((a, b) => severityRank[a.severity] - severityRank[b.severity] || a.farm.localeCompare(b.farm) || a.title.localeCompare(b.title));
  const counts = {
    farmsReviewed: farms.length,
    signals: signals.length,
    dataGaps: signals.filter(item => item.category === 'data_gap').length,
    staleEvidence: signals.filter(item => item.category === 'stale_evidence').length,
    followUps: signals.filter(item => item.category === 'follow_up').length,
    farmsNeedingAttention: new Set(signals.filter(item => item.severity === 'attention').map(item => item.farmId)).size,
  };
  return { generatedAt: new Date(now).toISOString(), counts, signals: signals.slice(0, 150), truncated: signals.length > 150 };
}

export function applyMonitoringResolutions(
  signals: MonitoringSignal[],
  entries: Row[],
): MonitoringSignal[] {
  const latest = new Map<string, Row>();
  for (const entry of entries) {
    const targetId = asText(entry.target_id);
    if (targetId && !latest.has(targetId)) latest.set(targetId, entry);
  }
  return signals.map(signal => {
    const entry = latest.get(signal.id);
    const details = entry?.details && typeof entry.details === 'object' && !Array.isArray(entry.details)
      ? entry.details as Record<string, unknown> : {};
    const resolved = entry?.action === 'resolved_intelligence_monitoring_signal';
    return {
      ...signal,
      resolutionStatus: resolved ? 'resolved' : 'open',
      resolutionNote: typeof details.note === 'string' ? details.note : '',
      resolvedAt: resolved ? asText(entry?.created_at) : null,
    };
  });
}
