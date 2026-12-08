import express, { Request, Response } from 'express';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, Type } from '@google/genai';
import { createClient } from '@supabase/supabase-js';
import { enforceApiRateLimit } from './api/_lib/rateLimit.js';
import type { VercelRequest, VercelResponse } from './api/_lib/types.js';
import chatHandler from './api/chat';
import commandHandler from './api/command';
import diseaseHandler from './api/disease';
import farmContextHandler from './api/farm-context';
import farmDecisionHandler from './api/farm-decision';
import geocodeHandler from './api/geocode';
import plantHandler from './api/plant';
import sentinelTileHandler from './api/sentinel-tile';
import soilImageHandler from './api/soil-image';
import soilHandler from './api/soil';
import watchdogHandler from './api/watchdog/[action]';
import weatherHandler from './api/weather';
import dotenv from 'dotenv';

dotenv.config();

const app = express();
const PORT = 3000;
app.disable('x-powered-by');
app.use((_req: Request, res: Response, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), geolocation=(self), microphone=(), payment=(), usb=()');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload');
  }
  next();
});

app.use(express.json({ limit: '6mb', verify: (req, _res, buffer) => { (req as Request & { rawBody?: Buffer }).rawBody = Buffer.from(buffer); } }));

type ServerlessHandler = (req: VercelRequest, res: VercelResponse) => unknown;

function mountServerlessHandler(route: string, handler: ServerlessHandler) {
  app.all(route, async (req: Request, res: Response, next) => {
    try {
      await handler(req as unknown as VercelRequest, res as unknown as VercelResponse);
    } catch (error) {
      next(error);
    }
  });
}

// Run the same API handlers locally and on Vercel so local testing exercises
// the production request validation, authentication, and response behaviour.
mountServerlessHandler('/api/chat', chatHandler);
app.all('/api/whatsapp/webhook', async (req: Request, res: Response, next) => {
  try {
    const apiRequest = Object.create(req) as Request & { query: Record<string, unknown> };
    Object.defineProperty(apiRequest, 'query', {
      value: { ...req.query, channel: 'whatsapp-webhook' },
      enumerable: true,
    });
    await farmDecisionHandler(apiRequest as unknown as VercelRequest, res as unknown as VercelResponse);
  } catch (error) {
    next(error);
  }
});

mountServerlessHandler('/api/command', commandHandler);
mountServerlessHandler('/api/disease', diseaseHandler);
mountServerlessHandler('/api/farm-context', farmContextHandler);
mountServerlessHandler('/api/geocode', geocodeHandler);
mountServerlessHandler('/api/plant', plantHandler);
mountServerlessHandler('/api/sentinel-tile', sentinelTileHandler);
mountServerlessHandler('/api/soil-image', soilImageHandler);
mountServerlessHandler('/api/soil', soilHandler);
mountServerlessHandler('/api/weather', weatherHandler);

app.all('/api/watchdog/:action', async (req: Request, res: Response, next) => {
  try {
    const apiRequest = Object.create(req) as Request & { query: Record<string, unknown> };
    Object.defineProperty(apiRequest, 'query', {
      value: { ...req.query, action: req.params.action },
      enumerable: true,
    });
    await watchdogHandler(apiRequest as unknown as VercelRequest, res as unknown as VercelResponse);
  } catch (error) {
    next(error);
  }
});

// Initialize Gemini SDK with User-Agent header for telemetry
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

// AI Predictor endpoint for Gemini-powered agricultural recommendations
app.post('/api/predict', async (req: Request, res: Response) => {
  try {
    const authorization = req.headers.authorization || '';
    const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
    const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
    const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
    if (!token || !supabaseUrl || !publishableKey) {
      res.status(401).json({ error: 'Sign in to use this service.' });
      return;
    }
    const authClient = createClient(supabaseUrl, publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: authData, error: authError } = await authClient.auth.getUser(token);
    if (authError || !authData.user) {
      res.status(401).json({ error: 'Your session is invalid. Sign in again.' });
      return;
    }
    if (!(await enforceApiRateLimit(
      req as unknown as VercelRequest,
      res as unknown as VercelResponse,
      { scope: 'legacy-weather-predictor', identity: authData.user.id, limit: 10, windowSeconds: 60 },
    ))) return;

    const rawBody = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const cleanLabel = (value: unknown, max: number) => typeof value === 'string'
      ? value.normalize('NFKC').replace(/[<>\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, max)
      : '';
    const districtName = cleanLabel(rawBody.districtName, 80);
    const cropName = cleanLabel(rawBody.cropName, 60);
    const weatherData = rawBody.weatherData && typeof rawBody.weatherData === 'object' && !Array.isArray(rawBody.weatherData)
      ? rawBody.weatherData as Record<string, unknown> : null;
    const currentRaw = weatherData?.current && typeof weatherData.current === 'object' && !Array.isArray(weatherData.current)
      ? weatherData.current as Record<string, unknown> : null;
    const dailyRaw = Array.isArray(weatherData?.daily) ? weatherData.daily.slice(0, 7) : [];
    const numericFields = (value: Record<string, unknown>) => Object.fromEntries(
      Object.entries(value).filter(([key, item]) =>
        /^[a-zA-Z0-9_]{1,50}$/.test(key) && typeof item === 'number' && Number.isFinite(item)
      ).slice(0, 30)
    );
    const current = currentRaw ? numericFields(currentRaw) : {};
    const daily = dailyRaw.filter(item => item && typeof item === 'object' && !Array.isArray(item))
      .map(item => numericFields(item as Record<string, unknown>));
    if (!districtName || !cropName || !Object.keys(current).length || !daily.length) {
      res.status(400).json({ error: 'Valid district, crop, and forecast data are required.' });
      return;
    }

    const systemInstruction = `You are a professional agricultural meteorologist and agronomist in Uganda.
    Your job is to analyze real-time and 7-day meteorological forecasts for a specific district and crop, and provide a highly localized agricultural weather prediction, crop health guide, risk alerts, and tactical farming tips.
    You must be extremely practical and speak in a clear, supportive tone that serves smallholder farmers in Uganda.`;

    const prompt = `Analyze the weather data and provide custom farming predictions for the district of ${districtName} focusing on the crop: ${cropName}.

Current Weather Details:
- Temperature: ${current.temperature}°C (Feels like: ${current.apparentTemperature || current.temperature}°C)
- Current Rainfall/Precipitation: ${current.rainfall} mm
- Relative Humidity: ${current.relativeHumidity}%
- Wind Speed: ${current.windSpeed} km/h (Direction: ${current.windDirection}°)
- Soil Temperature (6cm depth): ${current.soilTemperature}°C
- Soil Moisture (3-9cm depth): ${current.soilMoisture} m³/m³
- Evapotranspiration rate: ${current.evapotranspiration} mm

7-Day Forecast:
${JSON.stringify(daily, null, 2)}

Based on these exact conditions, return a JSON response summarizing the agricultural outlook, a specialized advisory for the selected crop "${cropName}", action-oriented farming tips, and active risk alerts.`;

    // Configure schema-enforced structured JSON output from Gemini
    const response = await ai.models.generateContent({
      model: 'gemini-3.8-flash',
      contents: prompt,
      config: {
        systemInstruction,
        temperature: 0.2, // low temp for objective agricultural reasoning
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            districtName: { type: Type.STRING },
            summary: { 
              type: Type.STRING, 
              description: 'A 1-2 sentence high-level summary of the agricultural weather conditions.' 
            },
            weeklyOutlook: { 
              type: Type.STRING, 
              description: 'A short paragraph explaining how the weather will evolve and its impact on general farming activities.' 
            },
            cropAdvisories: {
              type: Type.ARRAY,
              description: 'Contains specialized advisory for the specified crop',
              items: {
                type: Type.OBJECT,
                properties: {
                  cropName: { type: Type.STRING },
                  plantingScore: { 
                    type: Type.INTEGER, 
                    description: 'Score from 0 to 100 on how suitable current/upcoming weather is for planting this crop.' 
                  },
                  plantingAdvisory: { 
                    type: Type.STRING, 
                    description: 'Tactical advice on whether to plant, delay planting, prepare seeds, or wait for rains.' 
                  },
                  growthAdvisory: { 
                    type: Type.STRING, 
                    description: 'Specific crop care tips for the vegetative stage based on moisture/temp (e.g. weeding, mulching, fertilizer timing).' 
                  },
                  harvestScore: { 
                    type: Type.INTEGER, 
                    description: 'Score from 0 to 100 on how suitable the upcoming week is for harvesting/drying this crop.' 
                  },
                  harvestAdvisory: { 
                    type: Type.STRING, 
                    description: 'Tactical guidance on harvesting, crop drying, and damp prevention based on rain forecast.' 
                  },
                  pestDiseaseRisk: { 
                    type: Type.STRING, 
                    description: 'Overall threat level: Low, Medium, or High.' 
                  },
                  pestDiseaseAdvisory: { 
                    type: Type.STRING, 
                    description: 'Identify 1-2 specific crop diseases or pests that thrive in this weather (e.g. Armyworm, Maize Lethal Necrosis, Coffee rust, blight) and how to manage them.' 
                  },
                  irrigationGuidance: { 
                    type: Type.STRING, 
                    description: 'Specific advice on irrigation or trenching/drainage. If heavy rain is forecast, instruct on drainage to avoid waterlogging.' 
                  }
                },
                required: [
                  'cropName', 'plantingScore', 'plantingAdvisory', 'growthAdvisory', 
                  'harvestScore', 'harvestAdvisory', 'pestDiseaseRisk', 'pestDiseaseAdvisory', 'irrigationGuidance'
                ]
              }
            },
            generalFarmingTips: {
              type: Type.ARRAY,
              description: 'Exactly 3 action-oriented, practical farming tips for this week.',
              items: { type: Type.STRING }
            },
            riskAlerts: {
              type: Type.ARRAY,
              description: 'Active weather alerts for farmers (e.g., flash flooding, landslides, soil erosion, extreme heat, heavy winds). Return empty array if none.',
              items: { type: Type.STRING }
            }
          },
          required: ['districtName', 'summary', 'weeklyOutlook', 'cropAdvisories', 'generalFarmingTips', 'riskAlerts']
        }
      }
    });

    const text = response.text;
    if (!text) {
      throw new Error('Empty response from Gemini');
    }

    res.json(JSON.parse(text));
  } catch (error: any) {
    console.error('Error in /api/predict:', error instanceof Error ? error.name : 'UnknownError');
    res.status(500).json({ error: 'AI prediction is temporarily unavailable. Please try again.' });
  }
});

// Vite Middleware integration for development and static assets serving for production
async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[Server] Uganda Weather Predictor listening on http://localhost:${PORT}`);
  });
}

startServer();
