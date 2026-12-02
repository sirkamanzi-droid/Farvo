import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient } from '@supabase/supabase-js';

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
  const valid = denominator !== 0 && sample.SCL !== 6 && sample.SCL !== 3;
  const value = valid ? (sample.B08 - sample.B04) / denominator : 0;
  return {
    ndvi: [value],
    dataMask: [sample.dataMask * (valid ? 1 : 0)]
  };
}`;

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

  const plotId = typeof req.body?.plotId === 'string' ? req.body.plotId.trim() : '';
  if (!/^[0-9a-f-]{36}$/i.test(plotId)) {
    return res.status(400).json({ error: 'Select a valid mapped plot.' });
  }

  const { data: plot, error: plotError } = await supabase
    .from('farm_plots')
    .select('id,label,boundary_status,boundary_geojson')
    .eq('id', plotId)
    .eq('user_id', auth.user.id)
    .maybeSingle();

  if (plotError) {
    console.error('NDVI plot lookup failed:', plotError.message);
    return res.status(500).json({ error: 'Could not load this plot boundary.' });
  }
  if (!plot) return res.status(404).json({ error: 'This plot was not found in your account.' });
  if (plot.boundary_status !== 'mapped' || !plot.boundary_geojson) {
    return res.status(409).json({ error: 'Map this plot boundary before requesting satellite vegetation history.' });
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

  const clientId = process.env.COPERNICUS_CLIENT_ID;
  const clientSecret = process.env.COPERNICUS_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    return res.status(503).json({ error: 'Satellite analysis is not configured on the server.' });
  }

  try {
    const accessToken = await getAccessToken(clientId, clientSecret);
    const to = new Date();
    const from = new Date(to.getTime() - 180 * 24 * 60 * 60 * 1000);
    const requestBody = {
      input: {
        bounds: {
          geometry: { type: 'Polygon', coordinates: ring },
          properties: { crs: 'http://www.opengis.net/def/crs/OGC/1.3/CRS84' },
        },
        data: [{
          type: 'sentinel-2-l2a',
          dataFilter: { timeRange: { from: from.toISOString(), to: to.toISOString() }, maxCloudCoverage: 40, mosaickingOrder: 'leastCC' },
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
      return res.status(upstream.status === 401 ? 502 : upstream.status === 429 ? 429 : 502)
        .json({ error: upstream.status === 429 ? 'Satellite analysis is busy. Please try again later.' : 'Satellite vegetation history could not be retrieved.' });
    }
    const payload = await upstream.json() as { status?: string; data?: Array<Record<string, any>> };
    if (!Array.isArray(payload.data)) {
      return res.status(502).json({ error: 'Satellite provider returned an unexpected statistics response.' });
    }
    const series = payload.data.map((entry) => {
      const stats = entry.outputs?.ndvi?.bands?.B0?.stats || {};
      const mean = typeof stats.mean === 'number' && Number.isFinite(stats.mean) ? stats.mean : null;
      const stDev = typeof stats.stDev === 'number' && Number.isFinite(stats.stDev) ? stats.stDev : null;
      return {
        from: typeof entry.interval?.from === 'string' ? entry.interval.from : null,
        to: typeof entry.interval?.to === 'string' ? entry.interval.to : null,
        meanNdvi: mean,
        standardDeviation: stDev,
        sampleCount: Number.isFinite(stats.sampleCount) ? stats.sampleCount : null,
        noDataCount: Number.isFinite(stats.noDataCount) ? stats.noDataCount : null,
      };
    }).filter(point => point.from && point.to);
    return res.status(200).json({
      plotId: plot.id,
      plotName: plot.label,
      source: 'Copernicus Sentinel-2 L2A',
      index: 'NDVI',
      spatialResolutionMetres: 10,
      aggregationDays: 30,
      cloudFilterPercent: 40,
      period: { from: from.toISOString(), to: to.toISOString() },
      series,
      interpretationNote: 'NDVI is a vegetation greenness indicator, not a crop diagnosis or direct yield measurement. Cloud and missing pixels can reduce usable observations; compare the time series with field visits and crop stage.',
    });
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      return res.status(504).json({ error: 'Satellite analysis took too long. Please try again.' });
    }
    console.error('Sentinel-2 NDVI analysis error:', error instanceof Error ? error.message : 'Unknown error');
    return res.status(502).json({ error: 'Could not calculate plot vegetation history.' });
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
