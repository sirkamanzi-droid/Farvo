import type { VercelRequest, VercelResponse } from './_lib/types.js';
import { createClient } from '@supabase/supabase-js';
import { enforceApiRateLimit } from './_lib/rateLimit.js';

const TOKEN_URL = 'https://identity.dataspace.copernicus.eu/auth/realms/CDSE/protocol/openid-connect/token';
const PROCESS_URL = 'https://sh.dataspace.copernicus.eu/process/v1';
const HALF_WORLD = 20037508.342789244;
const EVALSCRIPT = `//VERSION=3
function setup() {
  return {
    input: [{ bands: ['B02', 'B03', 'B04', 'dataMask'] }],
    output: { bands: 4, sampleType: 'AUTO' }
  };
}
function evaluatePixel(sample) {
  return [
    2.5 * sample.B04,
    2.5 * sample.B03,
    2.5 * sample.B02,
    sample.dataMask
  ];
}`;

let cachedToken = '';
let tokenExpiresAt = 0;

async function getAccessToken(clientId: string, clientSecret: string): Promise<string> {
  if (cachedToken && Date.now() < tokenExpiresAt - 60_000) return cachedToken;
  const body = new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: clientId,
    client_secret: clientSecret,
  });
  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  if (!response.ok) throw new Error(`Copernicus authentication failed (${response.status}).`);
  const data = await response.json() as { access_token?: string; expires_in?: number };
  if (!data.access_token) throw new Error('Copernicus did not return an access token.');
  cachedToken = data.access_token;
  tokenExpiresAt = Date.now() + (Number(data.expires_in) || 300) * 1000;
  return cachedToken;
}

function tileBounds(z: number, x: number, y: number): number[] {
  const span = (2 * HALF_WORLD) / Math.pow(2, z);
  const minX = -HALF_WORLD + x * span;
  const maxX = minX + span;
  const maxY = HALF_WORLD - y * span;
  const minY = maxY - span;
  return [minX, minY, maxX, maxY];
}

export const config = { maxDuration: 30 };


const NDVI_EVALSCRIPT = `//VERSION=3
function setup() {
  return {
    input: [{ bands: ["B04", "B08", "SCL", "dataMask"] }],
    output: [
      { id: "ndvi", bands: 1, sampleType: "FLOAT32" },
      { id: "dataMask", bands: 1 }
    ]
  };
}
function evaluatePixel(sample) {
  const denominator = sample.B08 + sample.B04;
  const clearLand = sample.SCL === 4 || sample.SCL === 5;
  const valid = sample.dataMask === 1 && clearLand && denominator > 0;
  const value = valid ? (sample.B08 - sample.B04) / denominator : 0;
  return { ndvi: [value], dataMask: [valid ? 1 : 0] };
}`;

type NdviStats = {
  mean?: number;
  stDev?: number;
  sampleCount?: number;
  noDataCount?: number;
};

function getUtmEpsg(longitude: number): number {
  // Uganda spans UTM zones 35N and 36N.
  return longitude < 30 ? 32635 : 32636;
}

function projectToUtm(longitude: number, latitude: number, epsg: number): [number, number] {
  // WGS84 Transverse Mercator forward projection for Uganda's UTM zones 35N/36N.
  const a = 6378137;
  const f = 1 / 298.257223563;
  const k0 = 0.9996;
  const e2 = f * (2 - f);
  const ep2 = e2 / (1 - e2);
  const zone = epsg - 32600;
  const phi = latitude * Math.PI / 180;
  const lambda = longitude * Math.PI / 180;
  const lambda0 = ((zone - 1) * 6 - 180 + 3) * Math.PI / 180;
  const sinPhi = Math.sin(phi);
  const cosPhi = Math.cos(phi);
  const tanPhi = Math.tan(phi);
  const n = a / Math.sqrt(1 - e2 * sinPhi * sinPhi);
  const t = tanPhi * tanPhi;
  const c = ep2 * cosPhi * cosPhi;
  const aa = cosPhi * (lambda - lambda0);
  const e4 = e2 * e2;
  const e6 = e4 * e2;
  const m = a * (
    (1 - e2 / 4 - 3 * e4 / 64 - 5 * e6 / 256) * phi
    - (3 * e2 / 8 + 3 * e4 / 32 + 45 * e6 / 1024) * Math.sin(2 * phi)
    + (15 * e4 / 256 + 45 * e6 / 1024) * Math.sin(4 * phi)
    - (35 * e6 / 3072) * Math.sin(6 * phi)
  );
  const easting = 500000 + k0 * n * (
    aa + (1 - t + c) * Math.pow(aa, 3) / 6
    + (5 - 18 * t + t * t + 72 * c - 58 * ep2) * Math.pow(aa, 5) / 120
  );
  const northing = k0 * (
    m + n * tanPhi * (
      aa * aa / 2
      + (5 - t + 9 * c + 4 * c * c) * Math.pow(aa, 4) / 24
      + (61 - 58 * t + t * t + 600 * c - 330 * ep2) * Math.pow(aa, 6) / 720
    )
  );
  return [easting, northing];
}

async function handleNdviRequest(req: VercelRequest, res: VercelResponse) {
  const authorization = req.headers.authorization || '';
  const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const supabaseKey = process.env.VITE_SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!token || !supabaseUrl || !supabaseKey) {
    return res.status(401).json({ error: 'Please sign in to view plot vegetation history.' });
  }

  const supabase = createClient(supabaseUrl, supabaseKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data: auth, error: authError } = await supabase.auth.getUser(token);
  if (authError || !auth.user) {
    return res.status(401).json({ error: 'Your session is invalid. Please sign in again.' });
  }
  if (!(await enforceApiRateLimit(req, res, { scope: 'plot-satellite-analysis', identity: auth.user.id, limit: 3, windowSeconds: 3600 }))) return;

  const plotId = typeof req.body?.plotId === 'string' ? req.body.plotId.trim() : '';
  if (!/^[0-9a-f-]{36}$/i.test(plotId)) {
    return res.status(400).json({ error: 'Select a valid mapped plot.' });
  }

  const { data: plot, error: plotError } = await supabase
    .from('farm_plots')
    .select('id,label,boundary_status,boundary_validation_status,boundary_geojson,centroid_latitude,centroid_longitude')
    .eq('id', plotId)
    .eq('user_id', auth.user.id)
    .maybeSingle();

  if (plotError) {
    console.error('NDVI plot lookup failed:', plotError.message);
    return res.status(500).json({ error: 'Could not load this plot boundary.' });
  }
  if (!plot) return res.status(404).json({ error: 'This plot was not found in your account.' });
  if (plot.boundary_status !== 'mapped' || plot.boundary_validation_status !== 'valid' || !plot.boundary_geojson) {
    return res.status(409).json({ error: plot.boundary_validation_status === 'needs_review' ? 'This saved plot boundary needs correction before satellite analysis.' : 'Map this plot boundary before requesting satellite vegetation history.' });
  }

  const geometry = plot.boundary_geojson as { type?: unknown; coordinates?: unknown };
  const rings = Array.isArray(geometry.coordinates) ? geometry.coordinates : [];
  const ring = Array.isArray(rings[0]) ? rings[0] : [];
  if (geometry.type !== 'Polygon' || rings.length !== 1 || ring.length < 4 || ring.length > 1000 ||
      !ring.every((point: unknown) => Array.isArray(point) && point.length >= 2 &&
        typeof point[0] === 'number' && Number.isFinite(point[0]) && point[0] >= -180 && point[0] <= 180 &&
        typeof point[1] === 'number' && Number.isFinite(point[1]) && point[1] >= -90 && point[1] <= 90)) {
    return res.status(422).json({ error: 'The saved plot boundary is not a valid single-ring geographic polygon.' });
  }
  const first = ring[0] as number[];
  const last = ring[ring.length - 1] as number[];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    return res.status(422).json({ error: 'The saved plot boundary is not closed. Please review the plot map.' });
  }

  const now = Date.now();
  const { data: cached } = await supabase
    .from('plot_satellite_cache')
    .select('checked_at,response')
    .eq('plot_id', plotId)
    .eq('user_id', auth.user.id)
    .maybeSingle();
  if (cached?.response && Date.parse(cached.checked_at) > now - 24 * 60 * 60 * 1000) {
    return res.status(200).json({ ...cached.response, cached: true, lastCheckedAt: cached.checked_at });
  }

  const clientId = process.env.COPERNICUS_CLIENT_ID;
  const clientSecret = process.env.COPERNICUS_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    return res.status(503).json({ error: 'Satellite analysis is not configured on the server.' });
  }

  try {
    const accessToken = await getAccessToken(clientId, clientSecret);
    const to = new Date();
    const from = new Date(to.getTime() - 180 * 24 * 60 * 60 * 1000);
    const epsg = getUtmEpsg(Number(plot.centroid_longitude));
    const utmCrs = `http://www.opengis.net/def/crs/EPSG/0/${epsg}`;
    const projectedRing = (ring as number[][]).map(([longitude, latitude]) =>
      projectToUtm(longitude, latitude, epsg)
    );
    const requestBody = {
      input: {
        bounds: {
          geometry: { type: 'Polygon', coordinates: [projectedRing] },
          properties: { crs: utmCrs },
        },
        data: [{
          type: 'sentinel-2-l2a',
          dataFilter: { maxCloudCoverage: 80, mosaickingOrder: 'leastCC' },
        }],
      },
      aggregation: {
        timeRange: { from: from.toISOString(), to: to.toISOString() },
        aggregationInterval: { of: 'P30D' },
        evalscript: NDVI_EVALSCRIPT,
        resx: 10,
        resy: 10,
      },
    };
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 22000);
    let upstream: Response;
    try {
      upstream = await fetch('https://sh.dataspace.copernicus.eu/statistics/v1', {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(requestBody),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }
    if (!upstream.ok) {
      const detail = (await upstream.text()).slice(0, 500);
      console.error('Sentinel-2 NDVI statistics failed:', upstream.status, detail);
      return res.status(upstream.status === 429 ? 429 : 502)
        .json({ error: upstream.status === 429 ? 'Satellite analysis is busy. Please try again later.' : 'Satellite vegetation history could not be retrieved.' });
    }

    const payload = await upstream.json() as { data?: Array<Record<string, any>> };
    if (!Array.isArray(payload.data)) {
      return res.status(502).json({ error: 'Satellite provider returned an unexpected statistics response.' });
    }
    const series = payload.data.map((entry) => {
      const stats = (entry.outputs?.ndvi?.bands?.B0?.stats || {}) as NdviStats;
      const sampleCount = Number.isFinite(stats.sampleCount) ? Number(stats.sampleCount) : 0;
      const noDataCount = Number.isFinite(stats.noDataCount) ? Number(stats.noDataCount) : 0;
      const totalPixels = sampleCount + noDataCount;
      const validPixelPercent = totalPixels > 0 ? Number((sampleCount / totalPixels * 100).toFixed(2)) : 0;
      const mean = typeof stats.mean === 'number' && Number.isFinite(stats.mean) ? stats.mean : null;
      const usable = validPixelPercent >= 70 && sampleCount > 0;
      return {
        from: typeof entry.interval?.from === 'string' ? entry.interval.from : null,
        to: typeof entry.interval?.to === 'string' ? entry.interval.to : null,
        meanNdvi: usable ? mean : null,
        standardDeviation: typeof stats.stDev === 'number' && Number.isFinite(stats.stDev) ? stats.stDev : null,
        sampleCount,
        noDataCount,
        validPixelPercent,
      };
    }).filter(point => point.from && point.to);

    const lastClear = [...series].reverse().find(point => point.meanNdvi !== null && point.validPixelPercent >= 70);
    const responseBody = {
      plotId: plot.id,
      plotName: plot.label,
      source: 'Copernicus Sentinel-2 L2A',
      index: 'NDVI',
      spatialResolutionMetres: 10,
      aggregationDays: 30,
      cloudMaskResolutionMetres: 20,
      cloudFilterPercent: 80,
      projection: `EPSG:${epsg}`,
      period: { from: from.toISOString(), to: to.toISOString() },
      lastClearObservation: lastClear ? { date: lastClear.to, meanNdvi: lastClear.meanNdvi, validPixelPercent: lastClear.validPixelPercent } : null,
      series,
      interpretationNote: 'NDVI uses Sentinel-2 10m red and near-infrared bands. The Scene Classification Layer used for cloud masking is 20m. Periods below 70% valid pixels are withheld rather than interpolated. NDVI indicates vegetation greenness, not crop diagnosis or yield.',
    };

    const observationRows = series.map(point => ({
      plot_id: plotId,
      user_id: auth.user.id,
      observation_start: String(point.from).slice(0, 10),
      observation_end: String(point.to).slice(0, 10),
      mean_ndvi: point.meanNdvi,
      standard_deviation: point.standardDeviation,
      sample_count: point.sampleCount,
      no_data_count: point.noDataCount,
      valid_pixel_percent: point.validPixelPercent,
      spatial_resolution_m: 10,
      cloud_filter_percent: 80,
      source: 'Copernicus Sentinel-2 L2A',
      provider_metadata: { projection: `EPSG:${epsg}`, cloudMaskResolutionMetres: 20, aggregationDays: 30 },
    }));
    if (observationRows.length) {
      const { error: observationError } = await supabase.from('plot_satellite_observations')
        .upsert(observationRows, { onConflict: 'plot_id,observation_start,observation_end' });
      if (observationError) throw new Error(`Could not store satellite observations: ${observationError.message}`);
    }
    const checkedAt = new Date().toISOString();
    const { error: cacheError } = await supabase.from('plot_satellite_cache').upsert({
      plot_id: plotId,
      user_id: auth.user.id,
      provider: 'Copernicus Sentinel-2 L2A',
      checked_at: checkedAt,
      period_from: from.toISOString(),
      period_to: to.toISOString(),
      response: responseBody,
      updated_at: checkedAt,
    }, { onConflict: 'plot_id' });
    if (cacheError) throw new Error(`Could not cache satellite analysis: ${cacheError.message}`);

    return res.status(200).json({ ...responseBody, cached: false, lastCheckedAt: checkedAt });
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      return res.status(504).json({ error: 'Satellite analysis took too long. Please try again.' });
    }
    console.error('Sentinel-2 NDVI analysis error:', error instanceof Error ? error.message : 'Unknown error');
    return res.status(502).json({ error: 'Could not calculate or save plot vegetation history.' });
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method === 'POST' && req.query.mode === 'ndvi') {
    return handleNdviRequest(req, res);
  }
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  if (!(await enforceApiRateLimit(req, res, { scope: 'satellite-map-tile', limit: 120, windowSeconds: 60 }))) return;

  const clientId = process.env.COPERNICUS_CLIENT_ID;
  const clientSecret = process.env.COPERNICUS_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    return res.status(503).json({ error: 'Satellite imagery is not configured yet.' });
  }

  const z = Number(req.query.z);
  const x = Number(req.query.x);
  const y = Number(req.query.y);
  if (![z, x, y].every(Number.isInteger) || z < 6 || z > 19 || x < 0 || y < 0 || x >= 2 ** z || y >= 2 ** z) {
    return res.status(400).json({ error: 'Invalid tile coordinates.' });
  }

  try {
    const accessToken = await getAccessToken(clientId, clientSecret);
    const now = new Date();
    const to = now.toISOString().slice(0, 10) + 'T23:59:59Z';
    const fromDate = new Date(now.getTime() - 120 * 24 * 60 * 60 * 1000);
    const from = fromDate.toISOString().slice(0, 10) + 'T00:00:00Z';
    const requestBody = {
      input: {
        bounds: {
          properties: { crs: 'http://www.opengis.net/def/crs/EPSG/0/3857' },
          bbox: tileBounds(z, x, y),
        },
        data: [{
          type: 'sentinel-2-l2a',
          dataFilter: {
            timeRange: { from, to },
            maxCloudCoverage: 60,
            mosaickingOrder: 'leastCC',
          },
        }],
      },
      output: {
        width: 256,
        height: 256,
        responses: [{ identifier: 'default', format: { type: 'image/png' } }],
      },
      evalscript: EVALSCRIPT,
    };
    const upstream = await fetch(PROCESS_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        Accept: 'image/png',
      },
      body: JSON.stringify(requestBody),
    });
    if (!upstream.ok) {
      const detail = (await upstream.text()).slice(0, 500);
      console.error('Sentinel Hub tile request failed:', upstream.status, detail);
      return res.status(upstream.status === 401 ? 502 : upstream.status).json({
        error: `Sentinel-2 imagery request failed (${upstream.status}).`,
      });
    }
    const image = Buffer.from(await upstream.arrayBuffer());
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'public, s-maxage=86400, stale-while-revalidate=604800');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.status(200).send(image);
  } catch (error) {
    console.error('Sentinel-2 tile error:', error);
    return res.status(502).json({ error: 'Could not retrieve Sentinel-2 imagery.' });
  }
}
