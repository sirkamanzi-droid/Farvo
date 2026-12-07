export type SatelliteObservation = {
  observation_date?: string | null;
  index_name?: string | null;
  mean_value?: number | null;
  valid_pixel_percent?: number | null;
  cloud_percent?: number | null;
  sample_count?: number | null;
  spatial_scope?: string | null;
  spatial_resolution_m?: number | null;
  source?: string | null;
  period_start?: string | null;
  period_end?: string | null;
};

export type SatelliteQualityApprovedObservation = {
  observationDate: string;
  index: 'NDVI' | 'EVI';
  mean: number;
  validPixelPercent: number;
  cloudPercent: number | null;
  sampleCount: number;
  source: string;
  ageDays: number;
};

export type SatelliteCropAssessment = {
  status: 'unavailable' | 'insufficient_data' | 'stable' | 'declining';
  index: 'NDVI' | 'EVI';
  scope: 'district' | 'subcounty' | null;
  observationsUsed: number;
  latestObservationAt: string | null;
  latestMean: number | null;
  baselineMedian: number | null;
  absoluteChange: number | null;
  validPixelPercent: number | null;
  source: string | null;
  latestQualityApprovedObservation: SatelliteQualityApprovedObservation | null;
  explanation: string;
  limitation: string;
};

const finite = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

function validObservation(row: SatelliteObservation, now: number): boolean {
  const date = typeof row.observation_date === 'string' ? Date.parse(row.observation_date + 'T00:00:00Z') : NaN;
  const mean = finite(row.mean_value);
  const coverage = finite(row.valid_pixel_percent);
  const cloud = finite(row.cloud_percent);
  const samples = finite(row.sample_count);
  const hlsPixelQualityMasked = typeof row.source === 'string' &&
    row.source === 'NASA AppEEARS HLS Vegetation Indices';
  const cloudQualityPass = cloud !== null
    ? cloud >= 0 && cloud <= 20
    : hlsPixelQualityMasked;
  return Number.isFinite(date) && date <= now && now - date <= 120 * 86_400_000 &&
    mean !== null && mean >= -1 && mean <= 1 &&
    coverage !== null && coverage >= 60 &&
    cloudQualityPass &&
    samples !== null && samples >= 10 &&
    (row.index_name === 'NDVI' || row.index_name === 'EVI') &&
    (row.spatial_scope === 'district' || row.spatial_scope === 'subcounty');
}

function toQualityApprovedObservation(
  row: SatelliteObservation | undefined,
  now: number,
): SatelliteQualityApprovedObservation | null {
  if (!row || !validObservation(row, now)) return null;
  const date = String(row.observation_date);
  const timestamp = Date.parse(date + 'T00:00:00Z');
  const mean = finite(row.mean_value);
  const coverage = finite(row.valid_pixel_percent);
  const cloud = finite(row.cloud_percent);
  const samples = finite(row.sample_count);
  if (mean === null || coverage === null || samples === null ||
      (row.index_name !== 'NDVI' && row.index_name !== 'EVI')) return null;
  return {
    observationDate: date,
    index: row.index_name,
    mean,
    validPixelPercent: coverage,
    cloudPercent: cloud,
    sampleCount: samples,
    source: typeof row.source === 'string' && row.source.trim()
      ? row.source
      : 'Satellite source not recorded',
    ageDays: Math.max(0, Math.floor((now - timestamp) / 86_400_000)),
  };
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * Evaluates administrative-area vegetation trends only.
 * It also preserves the newest quality-approved observation for transparent
 * historical context when that observation is too old for a current trend.
 */
export function assessSatelliteCropIntelligence(
  observations: SatelliteObservation[],
  expectedScope: 'district' | 'subcounty' | null,
  now = Date.now(),
): SatelliteCropAssessment {
  const empty = (
    status: SatelliteCropAssessment['status'],
    explanation: string,
    latestQualityApprovedObservation: SatelliteQualityApprovedObservation | null = null,
    observationsUsed = 0,
  ): SatelliteCropAssessment => ({
    status, index: latestQualityApprovedObservation?.index || 'NDVI',
    scope: expectedScope, observationsUsed,
    latestObservationAt: null, latestMean: null, baselineMedian: null,
    absoluteChange: null, validPixelPercent: null, source: null,
    latestQualityApprovedObservation,
    explanation,
    limitation: 'Satellite observations represent the selected administrative area, not the farmer’s individual field. They cannot identify a crop, diagnose disease, or confirm the cause of vegetation change.',
  });

  if (!expectedScope) return empty('unavailable', 'The farm location is not verified well enough to select an administrative-area satellite sample.');

  const usable = observations
    .filter(row => validObservation(row, now) && row.spatial_scope === expectedScope)
    .sort((a, b) => String(b.observation_date).localeCompare(String(a.observation_date)));
  if (!usable.length) return empty(
    'insufficient_data',
    'There are no recent quality-approved satellite observations for this administrative area.',
  );

  const index = usable[0].index_name as 'NDVI' | 'EVI';
  const sameIndex = usable.filter(row => row.index_name === index)
    .sort((a, b) => String(a.observation_date).localeCompare(String(b.observation_date)));
  const latest = sameIndex[sameIndex.length - 1] || usable[0];
  const latestApproved = toQualityApprovedObservation(latest, now);

  if (sameIndex.length < 4) return empty(
    'insufficient_data',
    'There are not yet enough quality-approved observations for the same vegetation index to establish a reliable trend.',
    latestApproved,
    sameIndex.length,
  );

  const latestDate = Date.parse(String(latest.observation_date) + 'T00:00:00Z');
  if (now - latestDate > 30 * 86_400_000) return empty(
    'insufficient_data',
    'The latest quality-approved satellite observation is more than 30 days old; no current vegetation trend is reported.',
    latestApproved,
    sameIndex.length,
  );

  const baselineRows = sameIndex.slice(-4, -1);
  const latestMean = finite(latest.mean_value)!;
  const baseline = median(baselineRows.map(row => finite(row.mean_value)!));
  const change = latestMean - baseline;
  const decline = change <= -0.12 && latestMean < baseline * 0.8;
  const coverage = finite(latest.valid_pixel_percent);
  const source = typeof latest.source === 'string' ? latest.source : 'Satellite observation source not recorded';

  return {
    status: decline ? 'declining' : 'stable',
    index,
    scope: expectedScope,
    observationsUsed: sameIndex.length,
    latestObservationAt: String(latest.observation_date),
    latestMean,
    baselineMedian: baseline,
    absoluteChange: change,
    validPixelPercent: coverage,
    source,
    latestQualityApprovedObservation: latestApproved,
    explanation: decline
      ? 'The administrative-area vegetation index is materially below its recent baseline. This is a regional vegetation-change signal only; it does not establish that the registered crop on this farm is stressed.'
      : 'The latest administrative-area vegetation index does not show the configured material decline against its recent baseline.',
    limitation: 'Satellite observations represent the selected administrative area, not the farmer’s individual field. They cannot identify a crop, diagnose disease, or confirm the cause of vegetation change.',
  };
}
