export const OPEN_METEO_REQUEST_TIMEOUT_MS = 3500;
export const VILLAGE_GEOCODING_TIMEOUT_MS = 1000;

export const OPEN_METEO_CURRENT_VARIABLES = [
  'temperature_2m',
  'relative_humidity_2m',
  'apparent_temperature',
  'precipitation',
  'rain',
  'weather_code',
  'wind_speed_10m',
  'wind_direction_10m',
] as const;

export const OPEN_METEO_HOURLY_VARIABLES = [
  'temperature_2m',
  'precipitation_probability',
  'precipitation',
  'weather_code',
  'wind_speed_10m',
  'soil_temperature_6cm',
  'soil_moisture_3_to_9cm',
  'evapotranspiration',
] as const;

export const OPEN_METEO_DAILY_VARIABLES = [
  'weather_code',
  'temperature_2m_max',
  'temperature_2m_min',
  'precipitation_sum',
  'precipitation_probability_max',
  'wind_speed_10m_max',
  'et0_fao_evapotranspiration',
] as const;

export function buildOpenMeteoForecastParams(latitude: number, longitude: number): URLSearchParams {
  return new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
    current: OPEN_METEO_CURRENT_VARIABLES.join(','),
    hourly: OPEN_METEO_HOURLY_VARIABLES.join(','),
    daily: OPEN_METEO_DAILY_VARIABLES.join(','),
    timezone: 'Africa/Kampala',
  });
}

export function latestHourlyIndex(times: unknown, currentTime: unknown): number {
  if (!Array.isArray(times) || typeof currentTime !== 'string') return -1;
  const currentTimestamp = Date.parse(currentTime);
  if (!Number.isFinite(currentTimestamp)) return -1;

  let selectedIndex = -1;
  let selectedTimestamp = Number.NEGATIVE_INFINITY;
  for (let index = 0; index < times.length; index += 1) {
    const timestamp = typeof times[index] === 'string' ? Date.parse(times[index]) : Number.NaN;
    if (Number.isFinite(timestamp) && timestamp <= currentTimestamp && timestamp > selectedTimestamp) {
      selectedIndex = index;
      selectedTimestamp = timestamp;
    }
  }
  return selectedIndex;
}

export function hourlyNumber(hourly: unknown, key: string, index: number): number | null {
  if (!hourly || typeof hourly !== 'object' || index < 0) return null;
  const values = (hourly as Record<string, unknown>)[key];
  if (!Array.isArray(values)) return null;
  const value = values[index];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}


/**
 * Try the full forecast first, then retry with the smaller supported payload.
 * A thrown network/timeout error is treated the same as a non-2xx response.
 */
export async function fetchForecastWithFallback(
  primaryUrl: string,
  fallbackUrl: string,
  fetcher: typeof fetch = fetch,
  timeoutMs = OPEN_METEO_REQUEST_TIMEOUT_MS,
): Promise<Response> {
  const request = async (url: string): Promise<Response> => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetcher(url, {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
    } finally {
      clearTimeout(timeout);
    }
  };

  try {
    const primaryResponse = await request(primaryUrl);
    if (primaryResponse.ok) return primaryResponse;
    console.warn('Open-Meteo detailed forecast request failed; retrying with core forecast fields:', primaryResponse.status);
  } catch (error) {
    console.warn('Open-Meteo detailed forecast request errored; retrying with core forecast fields:', error instanceof Error ? error.name : 'Unknown error');
  }

  return request(fallbackUrl);
}
