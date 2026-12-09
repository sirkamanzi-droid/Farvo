import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOpenMeteoForecastParams,
  hourlyNumber,
  latestHourlyIndex,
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
