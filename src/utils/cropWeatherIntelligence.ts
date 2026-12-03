import type { WeatherData } from '../types';

export type CropWeatherRisk = {
  id: 'wet_conditions' | 'dry_spell' | 'strong_wind';
  title: string;
  detail: string;
};

const WATER_SENSITIVE_STAGES: Record<string, string[]> = {
  maize: ['establishment', 'flowering'],
  beans: ['establishment', 'flowering', 'pod_filling'],
  coffee: ['establishment', 'flowering', 'fruit_development'],
  banana: ['establishment', 'bunch_development'],
  tomato: ['establishment', 'flowering', 'fruiting'],
  'irish potato': ['establishment', 'tuber_initiation', 'bulking'],
};

function cropWetWeatherAdvice(crop: string, stage: string): string {
  if (crop === 'irish potato') return 'Check field drainage and inspect leaves for unusual dark or spreading spots. A forecast cannot diagnose late blight; seek local confirmation if symptoms appear.';
  if (crop === 'tomato') return 'Check drainage and inspect leaves and fruits for new spots or rotting. Avoid handling plants while foliage is wet.';
  if (crop === 'beans') return 'Check drainage and inspect both sides of leaves for new spots. Avoid moving through wet foliage where possible.';
  if (crop === 'coffee') return 'Check drainage and inspect leaves, branches and berries for unusual symptoms. Keep the garden clean.';
  if (crop === 'banana') return 'Check that excess water can drain away from the mat and inspect plants for signs of stress.';
  if (crop === 'maize' && stage === 'maturity') return 'Plan a dry harvest window where possible and protect harvested cobs or grain from rain.';
  return 'Check drainage and avoid working soil while it is saturated. Inspect the crop for any new symptoms.';
}

function cropDryWeatherAdvice(crop: string, stage: string): string {
  if (crop === 'maize' && stage === 'flowering') return 'Maize around tasselling and silking can be sensitive to water stress. Check soil moisture around the roots and observe whether leaves remain wilted during cooler hours.';
  if (crop === 'beans' && ['flowering', 'pod_filling'].includes(stage)) return 'Check soil moisture during flowering and pod filling. If water is available, use locally appropriate watering practices rather than assuming the forecast means the field is dry.';
  if (crop === 'coffee' && ['flowering', 'fruit_development'].includes(stage)) return 'Check soil moisture and ground cover around the root zone, especially on young or exposed plants.';
  if (crop === 'banana') return 'Check soil moisture around the mat and maintain suitable mulch. Confirm the soil is dry before deciding whether extra water is needed.';
  if (crop === 'tomato' && ['flowering', 'fruiting'].includes(stage)) return 'Check root-zone moisture and watch for persistent wilting or flower and fruit drop. Avoid sudden changes in watering.';
  if (crop === 'irish potato' && ['tuber_initiation', 'bulking'].includes(stage)) return 'Check soil moisture around developing tubers and avoid allowing the root zone to become very dry.';
  return 'Check actual soil moisture before deciding whether the crop needs water. A district forecast cannot show moisture in your field.';
}

export function buildCropWeatherRisks(
  crop: string,
  stage: string,
  weather: WeatherData | null,
): CropWeatherRisk[] {
  if (!weather?.daily?.length) return [];
  const nextThree = weather.daily.slice(0, 3);
  const rain = nextThree.reduce((sum, day) => sum + (Number.isFinite(day.precipitation) ? Math.max(0, day.precipitation) : 0), 0);
  const highRainDays = nextThree.filter(day => Number.isFinite(day.precipitationProbability) && day.precipitationProbability >= 70).length;
  const lowRainDays = nextThree.filter(day => Number.isFinite(day.precipitationProbability) && day.precipitationProbability <= 30).length;
  const risks: CropWeatherRisk[] = [];

  if (rain >= 20 || highRainDays >= 2) {
    risks.push({
      id: 'wet_conditions',
      title: 'Wet-weather watch · next 3 days',
      detail: cropWetWeatherAdvice(crop, stage),
    });
  }

  if (rain <= 2 && lowRainDays >= 2 && (WATER_SENSITIVE_STAGES[crop] ?? []).includes(stage)) {
    risks.push({
      id: 'dry_spell',
      title: 'Low-rainfall watch · next 3 days',
      detail: cropDryWeatherAdvice(crop, stage),
    });
  }

  const maxWind = Math.max(...nextThree.map(day => Number.isFinite(day.windSpeedMax) ? day.windSpeedMax : 0));
  if (maxWind >= 35 && ((crop === 'banana' && stage === 'bunch_development') || (crop === 'tomato' && ['vegetative', 'fruiting'].includes(stage)))) {
    risks.push({
      id: 'strong_wind',
      title: 'Strong-wind watch · next 3 days',
      detail: crop === 'banana'
        ? 'Check whether heavily loaded plants or bunches need support and look for plants leaning after windy conditions.'
        : 'Check stakes and plant supports, especially where plants are carrying fruit.',
    });
  }

  return risks;
}
