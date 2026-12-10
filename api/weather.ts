import type { VercelRequest, VercelResponse } from './_lib/types.js';
import { createClient } from '@supabase/supabase-js';
import { enforceApiRateLimit } from './_lib/rateLimit.js';
import { buildOpenMeteoForecastParams, hourlyNumber, latestHourlyIndex } from './_lib/openMeteoWeather.js';


const villageCoordinateCache = new Map<string, { latitude: number; longitude: number; expiresAt: number }>();
const normalisePlace = (value: string) => value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

async function resolveVillageCoordinates(village: string, subcounty: string, district: string): Promise<{ latitude: number; longitude: number } | null> {
  const key = [village, subcounty, district].map(normalisePlace).join('|');
  const cached = villageCoordinateCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return { latitude: cached.latitude, longitude: cached.longitude };

  const params = new URLSearchParams({ name: village, count: '100', language: 'en', format: 'json', countryCode: 'UG' });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(`https://geocoding-api.open-meteo.com/v1/search?${params.toString()}`, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) return null;
    const payload = await response.json();
    const candidates = Array.isArray(payload?.results) ? payload.results : [];
    const villageKey = normalisePlace(village);
    const districtKey = normalisePlace(district);
    const subcountyKey = normalisePlace(subcounty);
    const match = candidates.find((item: any) => {
      if (item.country_code !== 'UG' || !Number.isFinite(item.latitude) || !Number.isFinite(item.longitude)) return false;
      if (normalisePlace(String(item.name || '')) !== villageKey) return false;
      const admin = [item.admin1, item.admin2, item.admin3, item.admin4]
        .filter((value: unknown): value is string => typeof value === 'string' && value.trim().length > 0)
        .map((value: string) => normalisePlace(value));
      const hasDistrict = admin.some((value: string) => value === districtKey || value.includes(districtKey) || districtKey.includes(value));
      const hasSubcounty = admin.some((value: string) => value === subcountyKey || value.includes(subcountyKey) || subcountyKey.includes(value));
      return hasDistrict && hasSubcounty;
    });
    if (!match) return null;
    const coordinates = { latitude: Number(match.latitude), longitude: Number(match.longitude) };
    villageCoordinateCache.set(key, { ...coordinates, expiresAt: Date.now() + 6 * 60 * 60 * 1000 });
    return coordinates;
  } catch (error) {
    console.warn('Village geocoding unavailable; using saved administrative coordinates.', error instanceof Error ? error.message : 'Unknown error');
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function requireFarmer(req: VercelRequest): Promise<string | null> {
  const authorization = req.headers.authorization || '';
  const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const supabaseKey = process.env.VITE_SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_PUBLISHABLE_KEY;

  if (!token || !supabaseUrl || !supabaseKey) return null;

  const supabase = createClient(supabaseUrl, supabaseKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await supabase.auth.getUser(token);
  return !error && data.user ? data.user.id : null;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const userId = await requireFarmer(req);
    if (!userId) return res.status(401).json({ error: 'Please sign in to view your farm weather.' });
    if (!(await enforceApiRateLimit(req, res, { scope: 'farm-weather', identity: userId, limit: 60, windowSeconds: 60 }))) return;

    const { latitude, longitude } = req.query;
    if (typeof latitude !== 'string' || typeof longitude !== 'string' ||
      !latitude.trim() || !longitude.trim()) {
      return res.status(400).json({ error: 'Latitude and longitude are required.' });
    }

    const lat = Number(latitude);
    const lon = Number(longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) ||
      lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      return res.status(400).json({ error: 'Please provide valid farm coordinates.' });
    }

    const village = typeof req.query.village === 'string' ? req.query.village.trim().slice(0, 100) : '';
    const subcounty = typeof req.query.subcounty === 'string' ? req.query.subcounty.trim().slice(0, 100) : '';
    const district = typeof req.query.district === 'string' ? req.query.district.trim().slice(0, 100) : '';
    let forecastLatitude = lat;
    let forecastLongitude = lon;
    let forecastLocation = subcounty ? 'Sub-county forecast' : 'District-centre forecast';
    if (village && subcounty && district) {
      const villageCoordinates = await resolveVillageCoordinates(village, subcounty, district);
      if (villageCoordinates) {
        forecastLatitude = villageCoordinates.latitude;
        forecastLongitude = villageCoordinates.longitude;
        forecastLocation = `${village} area forecast`;
      } else {
        forecastLocation = 'Sub-county forecast';
      }
    }

    const params = buildOpenMeteoForecastParams(forecastLatitude, forecastLongitude);

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 9000);
    let response: Response;
    try {
      response = await fetch(`https://api.open-meteo.com/v1/forecast?${params.toString()}`, {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
    } finally {
      clearTimeout(timeout);
    }

    if (!response.ok) {
      console.warn('Open-Meteo detailed forecast request failed; retrying with core forecast fields:', response.status);
      const fallbackParams = new URLSearchParams({
        latitude: String(forecastLatitude),
        longitude: String(forecastLongitude),
        current: 'temperature_2m,apparent_temperature,precipitation,relative_humidity_2m,weather_code,wind_speed_10m,wind_direction_10m',
        daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max',
        timezone: 'Africa/Kampala',
        forecast_days: '7',
      });
      const fallbackController = new AbortController();
      const fallbackTimeout = setTimeout(() => fallbackController.abort(), 9000);
      try {
        response = await fetch(`https://api.open-meteo.com/v1/forecast?${fallbackParams.toString()}`, {
          signal: fallbackController.signal,
          headers: { Accept: 'application/json' },
        });
      } finally {
        clearTimeout(fallbackTimeout);
      }
    }

    if (!response.ok) {
      console.error('Open-Meteo core forecast request failed:', response.status);
      return res.status(502).json({ error: 'Weather provider is temporarily unavailable. Please try again.' });
    }

    const data = await response.json();
    const current = data?.current;
    const daily = data?.daily;
    const hourly = data?.hourly;
    const hourlyIndex = latestHourlyIndex(hourly?.time, current?.time);
    if (!current || !daily || !Array.isArray(daily.time) ||
      !Array.isArray(daily.temperature_2m_max) ||
      !Array.isArray(daily.temperature_2m_min) ||
      !Array.isArray(daily.weather_code) ||
      !Number.isFinite(current.temperature_2m) ||
      !Number.isFinite(current.weather_code) ||
      typeof current.time !== 'string' ||
      daily.time.length === 0 ||
      daily.time.length !== daily.temperature_2m_max.length ||
      daily.time.length !== daily.temperature_2m_min.length ||
      daily.time.length !== daily.weather_code.length) {
      console.error('Open-Meteo returned an incomplete or invalid forecast.');
      return res.status(502).json({ error: 'Weather provider returned incomplete data. Please try again.' });
    }

    return res.status(200).json({
      elevation: data.elevation,
      timezone: data.timezone,
      locationLabel: forecastLocation,
      current: {
        temperature: current.temperature_2m,
        apparentTemperature: current.apparent_temperature,
        rainfall: current.precipitation ?? current.rain,
        relativeHumidity: current.relative_humidity_2m,
        windSpeed: current.wind_speed_10m,
        windDirection: current.wind_direction_10m,
        weatherCode: current.weather_code,
        soilTemperature: hourlyNumber(hourly, 'soil_temperature_6cm', hourlyIndex),
        soilMoisture: hourlyNumber(hourly, 'soil_moisture_3_to_9cm', hourlyIndex),
        evapotranspiration: hourlyNumber(hourly, 'evapotranspiration', hourlyIndex) ?? 0,
        time: current.time,
      },
      daily: daily.time.map((dateString: string, index: number) => ({
        date: dateString,
        maxTemp: daily.temperature_2m_max[index],
        minTemp: daily.temperature_2m_min[index],
        precipitation: daily.precipitation_sum?.[index] ?? null,
        precipitationProbability: daily.precipitation_probability_max?.[index] ?? null,
        windSpeedMax: daily.wind_speed_10m_max?.[index] ?? null,
        weatherCode: daily.weather_code[index],
        evapotranspiration: daily.et0_fao_evapotranspiration?.[index] ?? null,
      })),
    });
  } catch (error) {
    console.error('Weather API error:', error instanceof Error ? error.message : 'Unknown error');
    return res.status(502).json({
      error: error instanceof Error && error.name === 'AbortError'
        ? 'Weather provider took too long to respond. Please try again.'
        : 'Weather is temporarily unavailable. Please try again.',
    });
  }
}
