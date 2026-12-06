import type { FarmContext } from './farmContext.js';
import { assessFarmDataIntegrity } from './intelligenceDataIntegrity.js';
import { buildFarmDecisionBrief, type FarmDecisionBrief } from './farmDecisionEngine.js';
import { assessSatelliteCropIntelligence, type SatelliteCropAssessment } from './satelliteCropIntelligence.js';

type NumericRecord = Record<string, unknown>;
export type IntelligenceWeather = { current?: NumericRecord; daily?: NumericRecord[] };
export type AgriculturalSignal = {
  id: string;
  level: 'info' | 'watch' | 'attention';
  title: string;
  explanation: string;
  evidence: string[];
  confidence: 'limited' | 'moderate';
};
export type FarmCropAssessment = {
  crop: string;
  variety: string | null;
  plantingDate: string | null;
  plantingDateType: string | null;
  daysSincePlanting: number | null;
  farmerRecordedGrowthStage: string | null;
  area: { value: number | null; unit: string | null; sharePercent: number | null };
  lastInputRecord: string | null;
};
export type AgriculturalAssessment = {
  generatedAt: string;
  farmId: string;
  farmLabel: string;
  location: {
    district: string | null;
    subcounty: string | null;
    verificationStatus: string;
    source: string | null;
    scope: 'subcounty' | 'district' | 'unconfirmed';
  };
  farmSizeAcres: number | null;
  selectedPlotId: null;
  evidenceCoverage: {
    weather: 'available' | 'missing';
    satelliteObservations: number;
    registeredCrops: number;
    soilAssessments: number;
    recentFarmEvents: number;
    verifiedExternalItems: number;
    cropPlantingDatesRecorded: number;
    farmerRecordedGrowthStages: number;
  };
  farmCrops: FarmCropAssessment[];
  satelliteCropIntelligence: SatelliteCropAssessment;
  livestock: Array<{ species: string; count: number | null }>;
  farmSignals: AgriculturalSignal[];
  recentActivity: Array<{ type: string; source: string | null; occurredAt: string | null; crop?: string | null; details?: string | null; status?: string | null; priorityId?: string | null; action?: string | null }>;
  soilAssessments: Array<{ crop: string | null; type: string; pH: number | null; texture: string | null; drainage: string | null; recordedAt: string | null }>;
  verifiedAdvisories: Array<{ title: string; summary: string | null; source: string | null; category: string | null; publishedAt: string | null; expiresAt: string | null; confidence: number | null; evidenceType: string | null; affectedCrops: string[] }>;
  careFollowUps: Array<{ crop: string; issue: string; status: string; nextReviewAt: string | null; reviewDue: boolean }>;
  limitations: string[];
  dataIntegrity: { issueCount: number; attentionCount: number; watchCount: number; issues: ReturnType<typeof assessFarmDataIntegrity> };
  decisionBrief: FarmDecisionBrief;
};

function finite(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}
function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}
function dateAgeHours(value: unknown, now: number): number | null {
  const parsed = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(parsed) ? Math.max(0, (now - parsed) / 3_600_000) : null;
}
function makeSignal(id: string, level: AgriculturalSignal['level'], title: string, explanation: string, evidence: string[], confidence: AgriculturalSignal['confidence'] = 'moderate'): AgriculturalSignal {
  return { id, level, title, explanation, evidence, confidence };
}

/**
 * Builds a farm-level evidence assessment. V1 intentionally has no plot,
 * polygon, satellite, or GPS-walk dependency. It never guesses crop stage.
 */
export function buildAgriculturalAssessment(
  context: FarmContext,
  weather: IntelligenceWeather | null,
  _selectedPlotId: string | null = null,
  now = Date.now(),
): AgriculturalAssessment {
  const current = weather?.current || {};
  const daily = Array.isArray(weather?.daily) ? weather.daily : [];
  const weatherAvailable = Object.keys(current).length > 0 || daily.length > 0;
  const crops = context.crops.length ? context.crops : (context.farm.crop ? [{ crop_name: context.farm.crop }] : []);
  const farmCrops: FarmCropAssessment[] = crops.map((crop: Record<string, any>) => {
    const plantingDate = text(crop.planting_date);
    const parsed = plantingDate ? Date.parse(`${plantingDate}T00:00:00Z`) : NaN;
    const days = Number.isFinite(parsed) ? Math.floor((Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate()) - parsed) / 86_400_000) : null;
    return {
      crop: text(crop.crop_name) || 'Unspecified crop',
      variety: text(crop.variety),
      plantingDate,
      plantingDateType: text(crop.planting_date_type),
      daysSincePlanting: days !== null && days >= 0 ? days : null,
      farmerRecordedGrowthStage: text(crop.growth_stage),
      area: { value: finite(crop.area_value), unit: text(crop.area_unit), sharePercent: finite(crop.area_share_percent) },
      lastInputRecord: text(crop.fertiliser_manure_applied),
    };
  });
  const dataIntegrityIssues = assessFarmDataIntegrity(context.farm, crops, context.soilAssessments, now);
  const verification = text(context.farm.location_verification_status) || 'legacy';
  const satelliteScope = verification === 'verified'
    ? (text(context.farm.subcounty_unit_id) ? 'subcounty' as const : 'district' as const)
    : null;
  const satelliteCropIntelligence = assessSatelliteCropIntelligence(context.satelliteObservations, satelliteScope, now);
  const farmSignals: AgriculturalSignal[] = [];
  if (satelliteCropIntelligence.status === 'declining') {
    farmSignals.push(makeSignal(
      'satellite-vegetation-decline', 'watch', 'Local-area vegetation signal has declined',
      satelliteCropIntelligence.explanation + ' Ask the farmer to check the actual crop and report what they observe before recommending treatment.',
      [
        `${satelliteCropIntelligence.index}: ${satelliteCropIntelligence.latestMean?.toFixed(2) ?? 'unknown'}`,
        `Recent baseline: ${satelliteCropIntelligence.baselineMedian?.toFixed(2) ?? 'unknown'}`,
        `Observation date: ${satelliteCropIntelligence.latestObservationAt ?? 'unknown'}`,
        `Spatial scope: ${satelliteCropIntelligence.scope ?? 'unknown'}`,
        `Valid pixels: ${satelliteCropIntelligence.validPixelPercent ?? 'unknown'}%`,
      ], 'limited'
    ));
  }
  for (const issue of dataIntegrityIssues) {
    farmSignals.push(makeSignal(
      `data-integrity-${issue.id}`,
      issue.severity === 'attention' ? 'attention' : 'watch',
      issue.title,
      issue.detail,
      [`Record type: ${issue.recordType}`, `Record ID: ${issue.recordId}`],
      'limited',
    ));
  }
  const locationScope = verification === 'location_unverified' ? 'unconfirmed' :
    (text(context.farm.subcounty) && verification === 'verified' ? 'subcounty' : 'district');
  if (verification !== 'verified') farmSignals.push(makeSignal(
    'farm-location-needs-confirmation','watch','Farm location needs confirmation',
    'Use district-level context only until the selected sub-county is confirmed. Do not present localised alerts as if they identify this farm precisely.',
    [`Location verification: ${verification}`],'limited'
  ));
  if (!weatherAvailable) farmSignals.push(makeSignal(
    'weather-unavailable','info','Weather evidence is unavailable',
    'No usable weather snapshot was supplied. Do not make weather-dependent farm recommendations until a current forecast is available.',
    ['No current or daily weather values supplied'],'limited'
  ));
  else {
    const observedAt = text(current.time);
    const age = dateAgeHours(observedAt, now);
    if (age !== null && age > 12) farmSignals.push(makeSignal(
      'weather-snapshot-stale','watch','Weather snapshot may be stale',
      'The supplied current-weather timestamp is more than 12 hours old. Refresh weather before making time-sensitive decisions.',
      [`Weather timestamp: ${observedAt}`],'limited'
    ));
    const temperature = finite(current.temperature);
    const humidity = finite(current.relativeHumidity);
    const moisture = finite(current.soilMoisture);
    if (temperature !== null && temperature >= 35) farmSignals.push(makeSignal(
      'high-temperature-watch','watch','High temperature conditions',
      'The supplied air-temperature reading is high. Check crop condition and actual field moisture; this reading alone does not establish crop heat damage.',
      [`Air temperature: ${temperature}°C`]
    ));
    if (humidity !== null && humidity >= 85) farmSignals.push(makeSignal(
      'high-humidity-watch','watch','Conditions may favour some fungal diseases',
      'High relative humidity can increase disease-conducive conditions for some crops. This is a monitoring signal, not evidence that disease is present.',
      [`Relative humidity: ${humidity}%`]
    ));
    if (moisture !== null && moisture >= 0.4) farmSignals.push(makeSignal(
      'high-modelled-soil-moisture','watch','Modelled soil moisture is elevated',
      'The weather provider reports elevated modelled soil moisture. Confirm drainage and actual field conditions before taking action.',
      [`Modelled soil moisture: ${Math.round(moisture * 100)}%`]
    ));
    const rainDays = daily.filter(day => (finite(day.precipitation) ?? 0) > 1).length;
    const rainData = daily.filter(day => finite(day.precipitation) !== null);
    const totalRain = rainData.reduce((sum, day) => sum + (finite(day.precipitation) ?? 0), 0);
    if (rainData.length && totalRain >= 50) farmSignals.push(makeSignal(
      'high-forecast-rainfall','attention','Substantial rainfall is forecast',
      'The supplied forecast indicates substantial accumulated rainfall. Check field drainage and consider crop stage before changing field activities.',
      [`Forecast rainfall: ${totalRain.toFixed(1)}mm across ${rainData.length} supplied days`],'limited'
    ));
    else if (rainData.length && rainDays === 0) farmSignals.push(makeSignal(
      'low-forecast-rain-days','info','Little measurable rain appears in the forecast',
      'No supplied forecast day exceeds 1mm of rain. Check actual soil moisture and water access before deciding whether irrigation is needed.',
      [`Forecast period: ${rainData.length} days with rainfall data`],'limited'
    ));
  }
  const plantingDatesRecorded = farmCrops.filter(crop => crop.plantingDate).length;
  const growthStagesRecorded = farmCrops.filter(crop => crop.farmerRecordedGrowthStage).length;
  for (const crop of farmCrops) {
    if (!crop.plantingDate) farmSignals.push(makeSignal(
      `planting-date-missing-${crop.crop.toLowerCase().replace(/[^a-z0-9]+/g,'-')}`,'info',
      `Planting date missing for ${crop.crop}`,
      'The crop is registered, but its planting date is not recorded. Omulimi cannot reliably estimate its age or provide date-based stage guidance.',
      ['Registered crop record'],'limited'
    ));
    else if (!crop.farmerRecordedGrowthStage) farmSignals.push(makeSignal(
      `growth-stage-unconfirmed-${crop.crop.toLowerCase().replace(/[^a-z0-9]+/g,'-')}`,'info',
      `Growth stage not confirmed for ${crop.crop}`,
      'The planting date is available, but the growth stage has not been confirmed. Days since planting are not enough to infer stage reliably across varieties and conditions.',
      [`Planting date: ${crop.plantingDate}`, `Days since planting: ${crop.daysSincePlanting ?? 'unknown'}`],'limited'
    ));
  }
  const soilAssessments = context.soilAssessments.slice(0, 5).map((soil: Record<string, any>) => ({
    crop: text(soil.crop),
    type: soil.mode === 'tested' ? 'measured soil test' : soil.mode === 'guided' ? 'guided field observations' : 'unknown assessment type',
    pH: finite(soil.measured_ph),
    texture: text(soil.texture),
    drainage: text(soil.drainage),
    recordedAt: text(soil.created_at),
  }));
  const latestSoilAge = dateAgeHours(context.soilAssessments[0]?.created_at, now);
  if (context.soilAssessments.length && latestSoilAge !== null && latestSoilAge > 24 * 180) farmSignals.push(makeSignal(
    'soil-assessment-old','watch','Saved soil assessment may be outdated',
    'The latest saved assessment is more than six months old. Confirm it still represents the field before relying on it.',
    [`Latest assessment: ${text(context.soilAssessments[0]?.created_at) || 'date unknown'}`],'limited'
  ));
  if (!context.soilAssessments.length) farmSignals.push(makeSignal(
    'soil-assessment-missing','info','No saved soil assessment',
    'There is no saved soil assessment for this farm. Avoid recommending soil amendments or fertiliser rates without relevant soil evidence.',
    ['Farm soil-assessment history'],'limited'
  ));
  const careFollowUps = context.cropCarePlans.map((plan: Record<string, any>) => {
    const next = text(plan.next_review_at);
    const time = next ? Date.parse(next) : NaN;
    const status = (text(plan.status) || '').toLowerCase();
    return {
      crop: text(plan.crop_name) || 'Crop',
      issue: text(plan.issue_name) || 'Recorded issue',
      status: text(plan.status) || 'open',
      nextReviewAt: next,
      reviewDue: Number.isFinite(time) && time <= now && !['completed','cancelled','canceled','resolved'].includes(status),
    };
  });
  const due = careFollowUps.filter(plan => plan.reviewDue);
  if (due.length) farmSignals.push(makeSignal(
    'crop-care-review-due','attention','Crop-care follow-up is due',
    'A saved crop-care plan has reached its next review date. Recheck the crop and update the plan using current field observations.',
    due.map(plan => `${plan.crop}: ${plan.issue} — review due ${plan.nextReviewAt}`),'moderate'
  ));
  if (!farmCrops.length) farmSignals.push(makeSignal(
    'farm-crops-missing','info','No active crops registered',
    'No active crop records are saved for this farm, so crop-specific advice cannot yet be matched reliably.',
    ['Farm crop register'],'limited'
  ));
  const limitations: string[] = [];
  if (!farmCrops.length) limitations.push('No active crop records are saved for this farm.');
  if (farmCrops.length && plantingDatesRecorded < farmCrops.length) limitations.push('One or more registered crops have no planting date.');
  if (farmCrops.length && growthStagesRecorded < farmCrops.length) limitations.push('One or more crop growth stages have not been confirmed; the engine does not guess stages from planting dates alone.');
  if (!context.soilAssessments.length) limitations.push('No saved soil assessments are available.');
  if (satelliteCropIntelligence.status === 'unavailable') limitations.push(satelliteCropIntelligence.explanation);
  if (satelliteCropIntelligence.status === 'insufficient_data') limitations.push(satelliteCropIntelligence.explanation);
  if (satelliteCropIntelligence.status === 'declining' || satelliteCropIntelligence.status === 'stable') limitations.push(satelliteCropIntelligence.limitation);
  if (!weatherAvailable) limitations.push('Weather data was not supplied to the engine.');
  if (verification !== 'verified') limitations.push('Farm location is not fully verified; local intelligence must remain at district scope.');
  if (weatherAvailable && daily.length < 7) limitations.push(`Only ${daily.length} forecast days were supplied.`);
  const assessment: Omit<AgriculturalAssessment, 'decisionBrief'> = {
    generatedAt: new Date(now).toISOString(),
    farmId: String(context.farm.id),
    farmLabel: text(context.farm.label) || 'Selected farm',
    location: {
      district: text(context.farm.district_name),
      subcounty: text(context.farm.subcounty),
      verificationStatus: verification,
      source: text(context.farm.location_source),
      scope: locationScope,
    },
    farmSizeAcres: finite(context.farm.farm_size_value),
    selectedPlotId: null,
    evidenceCoverage: {
      weather: weatherAvailable ? 'available' : 'missing',
      satelliteObservations: context.satelliteObservations.length,
      registeredCrops: farmCrops.length,
      soilAssessments: context.soilAssessments.length,
      recentFarmEvents: context.farmEvents.length,
      verifiedExternalItems: context.intelligenceItems.length,
      cropPlantingDatesRecorded: plantingDatesRecorded,
      farmerRecordedGrowthStages: growthStagesRecorded,
    },
    farmCrops,
    satelliteCropIntelligence,
    livestock: context.livestock.map((animal: Record<string, any>) => ({
      species: text(animal.species) || 'Unspecified livestock',
      count: finite(animal.animal_count),
    })),
    farmSignals,
    recentActivity: context.farmEvents.slice(0, 20).map((event: Record<string, any>) => {
      const payload = event.payload && typeof event.payload === 'object' && !Array.isArray(event.payload) ? event.payload : {};
      const isCropCareTask = payload.kind === 'crop_care_task';
      const isDecisionResponse = payload.kind === 'farm_decision_response';
      return {
        type: isCropCareTask ? 'crop care task' : isDecisionResponse ? 'farm decision response' : (text(event.event_type) || 'farm activity'),
        source: text(event.source),
        occurredAt: text(event.occurred_at),
        ...(isCropCareTask ? {
          crop: text(payload.crop_name),
          details: text(payload.activity),
          status: text(payload.status),
        } : {}),
        ...(isDecisionResponse ? {
          priorityId: text(payload.priority_id),
          action: text(payload.action),
          crop: text(payload.crop),
          details: text(payload.priority_title),
        } : {}),
      };
    }),
    soilAssessments,
    verifiedAdvisories: context.intelligenceItems.slice(0, 12).map((item: Record<string, any>) => ({
      title: text(item.title) || 'Verified agricultural update',
      summary: text(item.summary),
      source: text(item.source_name),
      category: text(item.category),
      publishedAt: text(item.published_at),
      expiresAt: text(item.expires_at),
      confidence: finite(item.confidence),
      evidenceType: text(item.evidence_type),
      affectedCrops: Array.isArray(item.affected_crops) ? item.affected_crops.filter((crop: unknown): crop is string => typeof crop === 'string').slice(0, 8) : [],
    })),
    careFollowUps,
    limitations,
    dataIntegrity: {
      issueCount: dataIntegrityIssues.length,
      attentionCount: dataIntegrityIssues.filter(issue => issue.severity === 'attention').length,
      watchCount: dataIntegrityIssues.filter(issue => issue.severity === 'watch').length,
      issues: dataIntegrityIssues,
    },
  };
  return { ...assessment, decisionBrief: buildFarmDecisionBrief(assessment) };
}
