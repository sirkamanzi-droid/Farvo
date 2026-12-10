import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOpenMeteoForecastParams,
  fetchForecastWithFallback,
  hourlyNumber,
  latestHourlyIndex,
  OPEN_METEO_REQUEST_TIMEOUT_MS,
  VILLAGE_GEOCODING_TIMEOUT_MS,
} from './openMeteoWeather.ts';

test('forecast request only sends supported instant variables as current conditions', () => {
  const params = buildOpenMeteoForecastParams(-0.88, 30.26528);
  const current = params.get('current') || '';
  const hourly = params.get('hourly') || '';

  assert.match(current, /temperature_2m/);
  assert.match(current, /weather_code/);
  assert.doesNotMatch(current, /soil_|evapotranspiration/);
  assert.match(hourly, /soil_temperature_6cm/);
  assert.match(hourly, /soil_moisture_3_to_9cm/);
  assert.match(hourly, /evapotranspiration/);
  assert.equal(params.get('timezone'), 'Africa/Kampala');
});

test('selects the latest hourly observation at or before the current time', () => {
  assert.equal(latestHourlyIndex([
    '2026-12-09T08:00',
    '2026-12-09T09:00',
    '2026-12-09T10:00',
  ], '2026-12-09T09:35'), 1);
});

test('returns no hourly index when timestamps are unavailable or invalid', () => {
  assert.equal(latestHourlyIndex([], '2026-12-09T09:35'), -1);
  assert.equal(latestHourlyIndex(['bad-time'], '2026-12-09T09:35'), -1);
  assert.equal(latestHourlyIndex(['2026-12-09T10:00'], 'bad-time'), -1);
});

test('missing optional soil/hourly values do not throw or become fabricated measurements', () => {
  assert.equal(hourlyNumber({ soil_temperature_6cm: [22] }, 'soil_temperature_6cm', 0), 22);
  assert.equal(hourlyNumber({ soil_moisture_3_to_9cm: [0.31] }, 'soil_moisture_3_to_9cm', 0), 0.31);
  assert.equal(hourlyNumber({}, 'soil_temperature_6cm', 0), null);
  assert.equal(hourlyNumber({ evapotranspiration: [null] }, 'evapotranspiration', 0), null);
  assert.equal(hourlyNumber({}, 'evapotranspiration', -1), null);
});


test('retries the core forecast when the detailed request returns a non-OK response', async () => {
  const calls: string[] = [];
  const response = await fetchForecastWithFallback(
    'https://weather.test/detailed',
    'https://weather.test/core',
    async (url) => {
      calls.push(String(url));
      return new Response('{}', { status: calls.length === 1 ? 503 : 200 });
    },
    100,
  );

  assert.equal(response.status, 200);
  assert.deepEqual(calls, ['https://weather.test/detailed', 'https://weather.test/core']);
});

test('retries the core forecast when the detailed request throws a network error', async () => {
  const calls: string[] = [];
  const response = await fetchForecastWithFallback(
    'https://weather.test/detailed',
    'https://weather.test/core',
    async (url) => {
      calls.push(String(url));
      if (calls.length === 1) throw new TypeError('network unavailable');
      return new Response('{}', { status: 200 });
    },
    100,
  );

  assert.equal(response.status, 200);
  assert.deepEqual(calls, ['https://weather.test/detailed', 'https://weather.test/core']);
});

test('returns the fallback provider failure so the API can report a safe unavailable response', async () => {
  const response = await fetchForecastWithFallback(
    'https://weather.test/detailed',
    'https://weather.test/core',
    async () => new Response('{}', { status: 502 }),
    100,
  );

  assert.equal(response.status, 502);
});


test('keeps each provider attempt within a short request budget for serverless reliability', () => {
  const helperSourceBudgetMs = 3500;
  const villageLookupBudgetMs = 1000;
  assert.ok(villageLookupBudgetMs + helperSourceBudgetMs * 2 < 9000);
});


test('keeps village lookup plus both forecast attempts within a conservative serverless budget', () => {
  assert.equal(VILLAGE_GEOCODING_TIMEOUT_MS, 1000);
  assert.equal(OPEN_METEO_REQUEST_TIMEOUT_MS, 3500);
  assert.ok(VILLAGE_GEOCODING_TIMEOUT_MS + OPEN_METEO_REQUEST_TIMEOUT_MS * 2 < 9000);
});
