import type { AgriculturalAssessment, AgriculturalSignal } from './agriculturalIntelligence.js';

export type FarmDecisionPriority = {
  id: string;
  urgency: 'now' | 'soon' | 'plan';
  score: number;
  title: string;
  reason: string;
  recommendedAction: string;
  crop: string | null;
  evidence: string[];
  confidence: 'limited' | 'moderate';
};

export type FarmDecisionBrief = {
  generatedAt: string;
  headline: string;
  nextStep: string;
  priorities: FarmDecisionPriority[];
  evidenceNote: string;
};

const resolvedStatuses = new Set(['completed', 'resolved', 'cancelled', 'canceled']);
const normalise = (value: string) => value.trim().toLowerCase();

function priorityFromSignal(signal: AgriculturalSignal): FarmDecisionPriority {
  const urgency = signal.level === 'attention' ? 'now' : signal.level === 'watch' ? 'soon' : 'plan';
  const score = signal.level === 'attention' ? 90 : signal.level === 'watch' ? 65 : 25;
  return {
    id: signal.id,
    urgency,
    score,
    title: signal.title,
    reason: signal.explanation,
    recommendedAction: signal.level === 'attention'
      ? 'Check the affected crop or farm condition today. Confirm it in the field before changing inputs or treatment.'
      : signal.level === 'watch'
        ? 'Inspect the relevant crop or farm condition and compare it with the evidence before taking action.'
        : 'Update the missing or limited record when you can; do not make a farm decision from this information alone.',
    crop: null,
    evidence: signal.evidence.slice(0, 4),
    confidence: signal.confidence,
  };
}

/**
 * Turns the existing farm assessment into a small, ranked decision queue.
 * This is deterministic and evidence-led: it does not diagnose, infer stages,
 * prescribe chemical inputs, or claim that a district forecast is a field sensor.
 */
export function buildFarmDecisionBrief(assessment: Omit<AgriculturalAssessment, 'decisionBrief'>): FarmDecisionBrief {
  const latestResponses = new Map<string, { action: string; occurredAt: string | null; crop: string | null; title: string | null }>();
  for (const activity of assessment.recentActivity) {
    if (activity.type !== 'farm decision response' || !activity.priorityId || latestResponses.has(activity.priorityId)) continue;
    if (activity.action !== 'handled' && activity.action !== 'needs_help') continue;
    latestResponses.set(activity.priorityId, {
      action: activity.action,
      occurredAt: activity.occurredAt,
      crop: activity.crop || null,
      title: activity.details || null,
    });
  }

  const priorities: FarmDecisionPriority[] = assessment.farmSignals
    .filter(signal => !['crop-care-review-due', 'soil-assessment-missing', 'weather-unavailable'].includes(signal.id) && !signal.id.startsWith('growth-stage-unconfirmed-'))
    .map(priorityFromSignal);

  for (const [priorityId, response] of latestResponses) {
    if (response.action === 'needs_help') {
      const helpId = `farmer-help-${priorityId}`;
      priorities.push({
        id: helpId,
        urgency: 'now',
        score: 99,
        title: `You requested help: ${response.title || 'farm priority'}`,
        reason: 'You asked for support with this farm priority.',
        recommendedAction: 'Acknowledge the request and follow up with the farmer to understand what support is needed.',
        crop: response.crop,
        evidence: [`Farmer requested help: ${response.occurredAt || 'time not recorded'}`],
        confidence: 'moderate',
      });
    }
  }

  for (const plan of assessment.careFollowUps) {
    if (!plan.reviewDue || resolvedStatuses.has(normalise(plan.status))) continue;
    priorities.push({
      id: `care-review-${normalise(plan.crop)}-${normalise(plan.issue)}`,
      urgency: 'now',
      score: 100,
      title: `Review ${plan.crop} care plan`,
      reason: `The saved care plan for “${plan.issue}” has reached its review date.`,
      recommendedAction: 'Recheck the crop, record what has changed, and update the care plan. Seek local extension support if the problem is worsening.',
      crop: plan.crop,
      evidence: [`Saved plan status: ${plan.status}`, `Review date: ${plan.nextReviewAt || 'not recorded'}`],
      confidence: 'moderate',
    });
  }

  for (const activity of assessment.recentActivity) {
    if (activity.type !== 'crop care task' || normalise(activity.status || '') !== 'needs_help') continue;
    priorities.push({
      id: `help-request-${(activity.crop || 'crop').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${activity.occurredAt || 'recent'}`,
      urgency: 'now',
      score: 98,
      title: `Farmer requested help with ${activity.crop || 'a crop task'}`,
      reason: activity.details || 'A crop-care activity was marked as needing help.',
      recommendedAction: 'Follow up with the farmer to understand what is preventing the task and what support is needed.',
      crop: activity.crop || null,
      evidence: [`Farmer update: needs help`, `Recorded: ${activity.occurredAt || 'time not recorded'}`],
      confidence: 'moderate',
    });
  }

  for (const advisory of assessment.verifiedAdvisories) {
    const crops = advisory.affectedCrops.filter(Boolean);
    priorities.push({
      id: `verified-advisory-${advisory.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 48)}`,
      urgency: 'soon',
      score: 72,
      title: advisory.title,
      reason: advisory.summary || 'A verified, unexpired agricultural update has been matched to this farm.',
      recommendedAction: 'Read the source update and check whether it applies to the crops or livestock actually present on this farm before acting.',
      crop: crops.length ? crops.join(', ') : null,
      evidence: [
        advisory.source ? `Source: ${advisory.source}` : 'Verified source; source name not recorded',
        advisory.publishedAt ? `Published: ${advisory.publishedAt}` : 'Publication date not recorded',
        advisory.evidenceType ? `Evidence type: ${advisory.evidenceType}` : 'Evidence type not recorded',
      ],
      confidence: advisory.confidence !== null && advisory.confidence >= 0.7 ? 'moderate' : 'limited',
    });
  }

  const cropNames = assessment.farmCrops.map(crop => crop.crop);
  for (const crop of assessment.farmCrops) {
    if (!crop.plantingDate) {
      priorities.push({
        id: `record-planting-date-${crop.crop.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
        urgency: 'plan',
        score: 32,
        title: `Record planting date for ${crop.crop}`,
        reason: 'The crop is registered, but its planting date is missing.',
        recommendedAction: 'Record the actual planting date if known. If it is only an estimate or planned date, label it that way; do not guess.',
        crop: crop.crop,
        evidence: ['Planting date not recorded'],
        confidence: 'limited',
      });
    }
    if (!crop.farmerRecordedGrowthStage) {
      priorities.push({
        id: `confirm-stage-${crop.crop.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
        urgency: 'plan',
        score: 35,
        title: `Confirm the growth stage of ${crop.crop}`,
        reason: 'The crop is registered, but its current growth stage has not been confirmed by the farmer.',
        recommendedAction: 'Select the stage that best matches what is visible in the field. Do not use days since planting as a substitute for observing the crop.',
        crop: crop.crop,
        evidence: [crop.plantingDate ? `Planting date recorded: ${crop.plantingDate}` : 'Planting date not recorded'],
        confidence: 'limited',
      });
    }
  }

  if (!assessment.evidenceCoverage.soilAssessments) {
    priorities.push({
      id: 'record-soil-evidence',
      urgency: 'plan',
      score: 20,
      title: 'Add soil evidence before choosing soil inputs',
      reason: 'No saved soil assessment is available for this farm.',
      recommendedAction: 'Record a soil assessment or obtain a soil test before choosing fertiliser, lime, or other soil amendments.',
      crop: cropNames.length ? cropNames.join(', ') : null,
      evidence: ['No saved soil assessments in the selected farm context'],
      confidence: 'limited',
    });
  }

  if (assessment.evidenceCoverage.weather === 'missing') {
    priorities.push({
      id: 'refresh-weather-evidence',
      urgency: 'plan',
      score: 30,
      title: 'Refresh farm weather information',
      reason: 'The decision engine did not receive a usable weather snapshot.',
      recommendedAction: 'Refresh the farm weather forecast before making weather-dependent decisions.',
      crop: null,
      evidence: ['No current or daily weather values supplied'],
      confidence: 'limited',
    });
  }

  const unique = new Map<string, FarmDecisionPriority>();
  for (const item of priorities) {
    const previous = unique.get(item.id);
    if (!previous || item.score > previous.score) unique.set(item.id, item);
  }
  for (const [priorityId, response] of latestResponses) {
    if (response.action === 'handled' || response.action === 'needs_help') unique.delete(priorityId);
  }
  const ranked = [...unique.values()]
    .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title))
    .slice(0, 6);

  const immediate = ranked.find(item => item.urgency === 'now');
  const headline = immediate
    ? 'A farm issue needs attention'
    : ranked.some(item => item.urgency === 'soon')
      ? 'A few things are worth checking soon'
      : ranked.length
        ? 'Your next farm priorities are ready'
        : 'No high-priority action is identified from the available evidence';

  const nextStep = ranked[0]?.recommendedAction
    || 'Continue routine field checks and keep crop, soil, and activity records up to date.';

  return {
    generatedAt: assessment.generatedAt,
    headline,
    nextStep,
    priorities: ranked,
    evidenceNote: 'Priorities are ranked from the saved farm records, supplied weather, farmer activity, and verified matched updates. A priority is a prompt to check evidence, not a diagnosis or proof of field conditions.',
  };
}
