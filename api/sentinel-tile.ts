import type { VercelRequest, VercelResponse } from '@vercel/node';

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

export default async function handler(req: VercelRequest, res: VercelResponse) {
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
