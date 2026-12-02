import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCropWeatherRisks } from './cropWeatherIntelligence';
import type { WeatherData } from '../types';

function weather(input: Partial<WeatherData> = {}): WeatherData {
  return {
    current: { temperature: 25, rainfall: 0, relativeHumidity: 65, windSpeed: 5, windDirection: 0, weatherCode: 1, evapotranspiration: 2, time: '2026-12-02T09:00' },
    daily: [
      { date: '2026-12-03', maxTemp: 28, minTemp: 18, precipitation: 0, precipitationProbability: 10, windSpeedMax: 10, weatherCode: 1, evapotranspiration: 2 },
      { date: '2026-12-04', maxTemp: 28, minTemp: 18, precipitation: 0, precipitationProbability: 10, windSpeedMax: 10, weatherCode: 1, evapotranspiration: 2 },
      { date: '2026-12-05', maxTemp: 28, minTemp: 18, precipitation: 0, precipitationProbability: 10, windSpeedMax: 10, weatherCode: 1, evapotranspiration: 2 },
    ],
    elevation: 1200,
    timezone: 'Africa/Kampala',
    ...input,
  };
}

test('does not create weather risks without a forecast', () => {
  assert.deepEqual(buildCropWeatherRisks('maize', 'flowering', null), []);
});

test('flags wet weather for potato and advises inspection without diagnosing disease', () => {
  const forecast = weather({ daily: [
    { date: '1', maxTemp: 25, minTemp: 18, precipitation: 12, precipitationProbability: 80, windSpeedMax: 10, weatherCode: 61, evapotranspiration: 2 },
    { date: '2', maxTemp: 25, minTemp: 18, precipitation: 10, precipitationProbability: 75, windSpeedMax: 10, weatherCode: 61, evapotranspiration: 2 },
    { date: '3', maxTemp: 25, minTemp: 18, precipitation: 0, precipitationProbability: 20, windSpeedMax: 10, weatherCode: 2, evapotranspiration: 2 },
  ]});
  const risks = buildCropWeatherRisks('irish potato', 'bulking', forecast);
  assert.equal(risks[0]?.id, 'wet_conditions');
  assert.match(risks[0]?.detail ?? '', /cannot diagnose late blight/i);
});

test('only flags dry spell for a water-sensitive confirmed crop stage', () => {
  const forecast = weather();
  assert.equal(buildCropWeatherRisks('maize', 'flowering', forecast)[0]?.id, 'dry_spell');
  assert.deepEqual(buildCropWeatherRisks('maize', 'maturity', forecast), []);
});

test('does not flag a dry spell when rain probability is not low', () => {
  const forecast = weather({ daily: [
    { date: '1', maxTemp: 25, minTemp: 18, precipitation: 0, precipitationProbability: 55, windSpeedMax: 10, weatherCode: 2, evapotranspiration: 2 },
    { date: '2', maxTemp: 25, minTemp: 18, precipitation: 0, precipitationProbability: 55, windSpeedMax: 10, weatherCode: 2, evapotranspiration: 2 },
    { date: '3', maxTemp: 25, minTemp: 18, precipitation: 0, precipitationProbability: 10, windSpeedMax: 10, weatherCode: 1, evapotranspiration: 2 },
  ]});
  assert.deepEqual(buildCropWeatherRisks('maize', 'flowering', forecast), []);
});

test('flags strong wind only for relevant supported stages', () => {
  const forecast = weather({ daily: [
    { date: '1', maxTemp: 25, minTemp: 18, precipitation: 0, precipitationProbability: 10, windSpeedMax: 40, weatherCode: 1, evapotranspiration: 2 },
    { date: '2', maxTemp: 25, minTemp: 18, precipitation: 0, precipitationProbability: 10, windSpeedMax: 20, weatherCode: 1, evapotranspiration: 2 },
    { date: '3', maxTemp: 25, minTemp: 18, precipitation: 0, precipitationProbability: 10, windSpeedMax: 20, weatherCode: 1, evapotranspiration: 2 },
  ]});
  const bunchRisks = buildCropWeatherRisks('banana', 'bunch_development', forecast);
  assert.ok(bunchRisks.some(risk => risk.id === 'strong_wind'));
  const establishmentRisks = buildCropWeatherRisks('banana', 'establishment', forecast);
  assert.ok(!establishmentRisks.some(risk => risk.id === 'strong_wind'));
});
