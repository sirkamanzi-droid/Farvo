import type { FarmContext } from './farmContext.js';

type NumericRecord = Record<string, unknown>;

export type IntelligenceWeather = {
  current?: NumericRecord;
  daily?: NumericRecord[];
};

export type AgriculturalSignal = {
  id: string;
  level: 'info' | 'watch' | 'attention';
  title: string;
  explanation: string;
  evidence: string[];
  confidence: 'limited' | 'moderate';
};

export type PlotAssessment = {
  plotId: string;
  plotName: string;
  boundary: { status: string; validationStatus: string; captureMethod: string; capturedAt: string | null; pointCount: number | null; meanGpsAccuracyMetres: number | null };
  area: { acres: number | null; hectares: number | null; source: string };
  location: { latitude: number | null; longitude: number | null; source: string | null; accuracyMetres: number | null };
  crops: Array<{
    crop: string;
    growthStage: string | null;
    plantingDate: string | null;
    latestSoilAssessment: {
      date: string | null;
      type: 'measured test' | 'guided observations' | 'unknown';
      pH: number | null;
      texture: string | null;
      drainage: string | null;
    } | null;
  }>;
  careHistory: Array<{
    planId: string;
    crop: string | null;
    issue: string | null;
    diagnosisStatus: string | null;
    status: string | null;
    startedAt: string | null;
    nextReviewAt: string | null;
    sourceScan: string | null;
    reviewDue: boolean;
  }>;
  signals: AgriculturalSignal[];
};

export type AgriculturalAssessment = {
  generatedAt: string;
  farmId: string;
  farmLabel: string;
  district: string | null;
  selectedPlotId: string | null;
  evidenceCoverage: {
    weather: 'available' | 'missing';
    registeredCrops: number;
    mappedPlots: number;
    soilAssessments: number;
    recentFarmEvents: number;
    verifiedExternalItems: number;
  };
  farmSignals: AgriculturalSignal[];
  plots: PlotAssessment[];
  satelliteObservations: Array<{
    plotId: string;
    observedFrom: string;
    observedTo: string;
    meanNdvi: number | null;
    validPixelPercent: number | null;
    spatialResolutionMetres: number;
    source: string;
  }>;
  recentActivity: Array<{
    type: string;
    source: string | null;
    occurredAt: string | null;
    plotId: string | null;
  }>;
  verifiedAdvisories: Array<{
    title: string;
    summary: string | null;
    source: string | null;
    category: string | null;
    publishedAt: string | null;
    expiresAt: string | null;
    confidence: string | null;
    evidenceType: string | null;
    affectedCrops: string[];
  }>;
  limitations: string[];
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

function makeSignal(
  id: string,
  level: AgriculturalSignal['level'],
  title: string,
  explanation: string,
  evidence: string[],
  confidence: AgriculturalSignal['confidence'] = 'moderate',
): AgriculturalSignal {
  return { id, level, title, explanation, evidence, confidence };
}

/**
 * Creates a farm-scoped evidence assessment from the signed-in farmer's
 * owner-scoped records and a sanitised weather snapshot. It deliberately
 * produces risk signals, not diagnoses or chemical/application instructions.
 */
export function buildAgriculturalAssessment(
  context: FarmContext,
  weather: IntelligenceWeather | null,
  selectedPlotId: string | null = null,
  now = Date.now(),
): AgriculturalAssessment {
  const current = weather?.current || {};
  const daily = Array.isArray(weather?.daily) ? weather!.daily! : [];
  const weatherAvailable = Object.keys(current).length > 0 || daily.length > 0;
  const farmSignals: AgriculturalSignal[] = [];
  const plots: PlotAssessment[] = context.plots.map((plot) => {
    const plotCrops = context.crops.filter((crop) => crop.plot_id === plot.id);
    const soil = context.soilAssessments.find((item) => item.plot_id === plot.id) || null;
    const plotCarePlans = context.cropCarePlans.filter((plan) => plan.plot_id === plot.id);
    const signals: AgriculturalSignal[] = [];

    const careHistory = plotCarePlans.map((plan) => {
      const nextReviewAt = text(plan.next_review_at);
      const reviewTime = nextReviewAt ? Date.parse(nextReviewAt) : NaN;
      const planStatus = (text(plan.status) || '').toLowerCase();
      const reviewDue = Number.isFinite(reviewTime) && reviewTime <= now &&
        !['completed', 'cancelled', 'canceled', 'resolved'].includes(planStatus);
      return {
        planId: String(plan.id),
        crop: text(plan.crop_name),
        issue: text(plan.issue_name),
        diagnosisStatus: text(plan.diagnosis_status),
        status: text(plan.status),
        startedAt: text(plan.started_at) || text(plan.created_at),
        nextReviewAt,
        sourceScan: text(plan.source_scan),
        reviewDue,
      };
    });

    const dueReviews = careHistory.filter((plan) => plan.reviewDue);
    if (dueReviews.length) {
      signals.push(makeSignal(
        'crop-care-review-due',
        'attention',
        'Crop-care follow-up is due',
        'A saved crop-care plan has reached its next review date. Recheck the crop and update the plan based on what is currently visible in the field.',
        dueReviews.map((plan) => `${plan.crop || 'Crop'}: ${plan.issue || 'recorded issue'} — review due ${plan.nextReviewAt}`),
        'moderate',
      ));
    }

    if (!plotCrops.length) {
      signals.push(makeSignal(
        'plot-crop-record-missing',
        'info',
        'No active crop is linked to this plot',
        'The farm record does not identify an active crop for this plot, so crop-specific advice cannot be matched reliably.',
        ['Saved plot record'],
        'limited',
      ));
    }

    if (soil) {
      const age = dateAgeHours(soil.created_at, now);
      if (age !== null && age > 24 * 180) {
        signals.push(makeSignal(
          'soil-assessment-old',
          'watch',
          'Soil assessment may be outdated',
          'This saved assessment is more than six months old. Consider whether field conditions or management have changed before relying on it.',
          [`Assessment recorded ${text(soil.created_at) || 'on an unknown date'}`],
          'moderate',
        ));
      }
    } else {
      signals.push(makeSignal(
        'plot-soil-record-missing',
        'info',
        'No soil assessment linked to this plot',
        'There is no saved soil assessment explicitly linked to this plot. Avoid applying soil amendments based on another field’s results.',
        ['Plot-linked soil assessment lookup'],
        'limited',
      ));
    }

    return {
      plotId: String(plot.id),
      plotName: text(plot.label) || 'Unnamed plot',
      boundary: {
        status: text(plot.boundary_status) || 'needs_boundary',
        validationStatus: text(plot.boundary_validation_status) || 'unverified',
        captureMethod: text(plot.mapping_method) || 'point',
        capturedAt: text(plot.boundary_captured_at),
        pointCount: finite(plot.boundary_point_count),
        meanGpsAccuracyMetres: finite(plot.boundary_mean_accuracy_m),
      },
      area: {
        acres: finite(plot.area_acres),
        hectares: finite(plot.area_hectares),
        source: text(plot.area_source) || 'unknown',
      },
      location: {
        latitude: finite(plot.centroid_latitude),
        longitude: finite(plot.centroid_longitude),
        source: text(plot.centroid_source),
        accuracyMetres: finite(plot.centroid_accuracy_m),
      },
      crops: plotCrops.map((crop) => ({
        crop: text(crop.crop_name) || 'Unspecified crop',
        growthStage: text(crop.growth_stage),
        plantingDate: text(crop.planting_date),
        latestSoilAssessment: soil ? {
          date: text(soil.created_at),
          type: soil.mode === 'tested' ? 'measured test' : soil.mode === 'guided' ? 'guided observations' : 'unknown',
          pH: finite(soil.measured_ph),
          texture: text(soil.texture),
          drainage: text(soil.drainage),
        } : null,
      })),
      careHistory,
      signals,
    };
  });

  const temperature = finite(current.temperature);
  const humidity = finite(current.relativeHumidity);
  const moisture = finite(current.soilMoisture);
  const forecastRain = daily.reduce((sum, day) => sum + (finite(day.precipitation) ?? 0), 0);
  const forecastRainDays = daily.filter((day) => (finite(day.precipitation) ?? 0) > 1).length;
  const forecastDaysWithRainData = daily.filter((day) => finite(day.precipitation) !== null).length;

  if (!weatherAvailable) {
    farmSignals.push(makeSignal(
      'weather-unavailable',
      'info',
      'Weather evidence is unavailable',
      'No usable weather snapshot was supplied for this assessment. Weather-dependent advice should wait until the selected farm location has a fresh forecast.',
      ['No current or daily weather values supplied'],
      'limited',
    ));
  } else {
    const observedAt = text(current.time);
    if (observedAt) {
      const age = dateAgeHours(observedAt, now);
      if (age !== null && age > 12) {
        farmSignals.push(makeSignal(
          'weather-snapshot-stale',
          'watch',
          'Weather snapshot may be stale',
          'The supplied current-weather timestamp is more than 12 hours old. Refresh weather before making time-sensitive decisions.',
          [`Weather timestamp: ${observedAt}`],
          'moderate',
        ));
      }
    }

    if (temperature !== null && temperature >= 35) {
      farmSignals.push(makeSignal(
        'high-temperature-watch',
        'watch',
        'High temperature conditions',
        'The supplied air-temperature reading is high. Check crop condition and field moisture; this reading alone does not establish crop heat damage.',
        [`Air temperature: ${temperature}°C`],
      ));
    }

    if (humidity !== null && humidity >= 85) {
      farmSignals.push(makeSignal(
        'high-humidity-watch',
        'watch',
        'Conditions may favour some fungal diseases',
        'High relative humidity can increase disease-conducive conditions for some crops. It is a monitoring signal, not evidence that a disease is present.',
        [`Relative humidity: ${humidity}%`],
      ));
    }

    if (moisture !== null && moisture >= 0.4) {
      farmSignals.push(makeSignal(
        'high-modelled-soil-moisture',
        'watch',
        'Modelled soil moisture is elevated',
        'The weather provider reports elevated soil moisture for its modelled soil layer. Confirm drainage and actual field conditions before taking action.',
        [`Modelled soil moisture: ${Math.round(moisture * 100)}%`],
      ));
    }

    if (forecastDaysWithRainData > 0 && forecastRain >= 50) {
      farmSignals.push(makeSignal(
        'high-forecast-rainfall',
        'attention',
        'Substantial rainfall is forecast',
        'The available forecast indicates substantial accumulated rainfall. Inspect field drainage and avoid assuming all plots will respond the same way.',
        [`Forecast rainfall: ${forecastRain.toFixed(1)}mm across ${forecastDaysWithRainData} supplied forecast days`],
      ));
    } else if (forecastDaysWithRainData > 0 && forecastRainDays === 0) {
      farmSignals.push(makeSignal(
        'low-forecast-rain-days',
        'info',
        'Little measurable rain appears in the supplied forecast',
        'No forecast day in the supplied period exceeds 1mm of rain. Check actual soil moisture and water access before deciding whether irrigation is needed.',
        [`Forecast period: ${forecastDaysWithRainData} days with rainfall data`],
      ));
    }
  }

  const selectedPlotExists = selectedPlotId
    ? context.plots.some((plot) => String(plot.id) === selectedPlotId)
    : false;
  if (selectedPlotId && !selectedPlotExists) {
    farmSignals.push(makeSignal(
      'selected-plot-not-found',
      'info',
      'Selected plot was not found in this farm',
      'The requested plot does not match a saved plot in the verified farm context. Do not apply plot-specific recommendations until the farmer selects a valid plot.',
      ['Selected plot ID did not match saved farm plots'],
      'limited',
    ));
  }

  const limitations: string[] = [];
  if (!context.crops.length) limitations.push('No active crop records are saved for this farm.');
  if (!context.plots.length) limitations.push('No plots are saved for this farm.');
  else if (!context.plots.some((plot) => plot.boundary_status === 'mapped' && plot.boundary_validation_status === 'valid')) limitations.push('No plot has a validated GPS boundary. Point-only locations and farmer-reported acreage provide geographic context but are not polygon boundaries.');
  if (!context.soilAssessments.length) limitations.push('No saved soil assessments are available.');
  if (!weatherAvailable) limitations.push('Weather data was not supplied to the engine.');
  if (!selectedPlotId) limitations.push('No individual plot was selected; plot-specific conclusions are limited.');
  if (weatherAvailable && daily.length < 7) limitations.push(`Only ${daily.length} forecast days were supplied.`);

  return {
    generatedAt: new Date(now).toISOString(),
    farmId: String(context.farm.id),
    farmLabel: text(context.farm.label) || 'Selected farm',
    district: text(context.farm.district_name),
    selectedPlotId: selectedPlotExists ? selectedPlotId : null,
    evidenceCoverage: {
      weather: weatherAvailable ? 'available' : 'missing',
      registeredCrops: context.crops.length,
      mappedPlots: context.plots.filter((plot) => plot.boundary_status === 'mapped' && plot.boundary_validation_status === 'valid').length,
      soilAssessments: context.soilAssessments.length,
      recentFarmEvents: context.farmEvents.length,
      verifiedExternalItems: context.intelligenceItems.length,
    },
    farmSignals,
    plots: selectedPlotId
      ? (selectedPlotExists ? plots.filter((plot) => plot.plotId === selectedPlotId) : [])
      : plots,
    satelliteObservations: context.satelliteObservations
      .filter((observation) => context.plots.some((plot) => String(plot.id) === String(observation.plot_id)))
      .filter((observation) => selectedPlotId ? selectedPlotExists && String(observation.plot_id) === selectedPlotId : true)
      .slice(0, 24)
      .map((observation) => ({
        plotId: String(observation.plot_id),
        observedFrom: text(observation.observation_start) || '',
        observedTo: text(observation.observation_end) || '',
        meanNdvi: finite(observation.mean_ndvi),
        validPixelPercent: finite(observation.valid_pixel_percent),
        spatialResolutionMetres: finite(observation.spatial_resolution_m) || 10,
        source: text(observation.source) || 'unknown source',
      })),
    recentActivity: context.farmEvents.slice(0, 12).map((event) => ({
      type: text(event.event_type) || 'farm activity',
      source: text(event.source),
      occurredAt: text(event.occurred_at),
      plotId: text(event.plot_id),
    })),
    verifiedAdvisories: context.intelligenceItems.slice(0, 12).map((item) => ({
      title: text(item.title) || 'Verified agricultural update',
      summary: text(item.summary),
      source: text(item.source_name),
      category: text(item.category),
      publishedAt: text(item.published_at),
      expiresAt: text(item.expires_at),
      confidence: text(item.confidence),
      evidenceType: text(item.evidence_type),
      affectedCrops: Array.isArray(item.affected_crops)
        ? item.affected_crops.filter((crop): crop is string => typeof crop === 'string').slice(0, 8)
        : [],
    })),
    limitations,
  };
}
