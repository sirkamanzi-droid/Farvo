import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient } from '@supabase/supabase-js';
import { loadFarmContext } from './_lib/farmContext.js';
import { buildCarePlanFollowUps } from './_lib/farmFeedback.js';
import { buildAgriculturalAssessment, type IntelligenceWeather } from './_lib/agriculturalIntelligence.js';

function safeWeather(value: unknown): IntelligenceWeather | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const source = value as Record<string, unknown>;
  const numeric = ['temperature', 'relativeHumidity', 'soilMoisture', 'precipitation'];
  const currentSource = source.current && typeof source.current === 'object' && !Array.isArray(source.current)
    ? source.current as Record<string, unknown> : {};
  const current: Record<string, number | string> = {};
  for (const key of numeric) {
    const candidate = currentSource[key];
    if (typeof candidate === 'number' && Number.isFinite(candidate)) current[key] = candidate;
  }
  if (typeof currentSource.time === 'string') {
    const time = currentSource.time.slice(0, 40).replace(/[^0-9T:+.Z -]/g, '');
    if (time) current.time = time;
  }
  const daily = (Array.isArray(source.daily) ? source.daily.slice(0, 7) : []).flatMap(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return [];
    const row = item as Record<string, unknown>;
    const clean: Record<string, number | string> = {};
    if (typeof row.date === 'string') clean.date = row.date.slice(0, 10).replace(/[^0-9-]/g, '');
    if (typeof row.precipitation === 'number' && Number.isFinite(row.precipitation)) clean.precipitation = row.precipitation;
    return [clean];
  });
  return Object.keys(current).length || daily.length ? { current, daily } : null;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const authorization = req.headers.authorization || '';
    const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
    const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
    const supabaseKey = process.env.VITE_SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_PUBLISHABLE_KEY;
    if (!token || !supabaseUrl || !supabaseKey) {
      return res.status(401).json({ error: 'Please sign in to view your farm priorities.' });
    }

    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const farmId = typeof body.farmId === 'string' ? body.farmId.trim() : '';
    if (!farmId || farmId.length > 80) {
      return res.status(400).json({ error: 'A valid farm ID is required.' });
    }

    const supabase = createClient(supabaseUrl, supabaseKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
    const { data: authData, error: authError } = await supabase.auth.getUser(token);
    if (authError || !authData.user) {
      return res.status(401).json({ error: 'Your session is invalid. Please sign in again.' });
    }

    const context = await loadFarmContext(supabase, authData.user.id, farmId);
    if (!context) return res.status(404).json({ error: 'That farm is not available in your account.' });

    const assessment = buildAgriculturalAssessment(context, safeWeather(body.weather));
    res.setHeader('Cache-Control', 'private, no-store');
    const supportUpdates = context.farmEvents
      .filter(event => event.source === 'agronomist' && event.related_event_id)
      .flatMap(event => {
        const payload = event.payload && typeof event.payload === 'object' && !Array.isArray(event.payload) ? event.payload as Record<string, unknown> : {};
        if (payload.kind !== 'farm_support_update' || !['investigating', 'guidance_sent', 'resolved'].includes(String(payload.status))) return [];
        return [{
          requestId: String(event.related_event_id),
          status: payload.status,
          note: typeof payload.note === 'string' ? payload.note.slice(0, 500) : '',
          updatedAt: typeof event.occurred_at === 'string' ? event.occurred_at : null,
        }];
      })
      .sort((left, right) => String(right.updatedAt || '').localeCompare(String(left.updatedAt || '')))
      .slice(0, 5);
    const carePlanFollowUps = buildCarePlanFollowUps(context.cropCarePlans, context.farmEvents);
    return res.status(200).json({ decisionBrief: assessment.decisionBrief, supportUpdates, carePlanFollowUps });
  } catch (error) {
    console.error('Farm decision request failed:', error instanceof Error ? error.message : 'Unknown error');
    return res.status(503).json({ error: 'Farm priorities are temporarily unavailable. Please try again shortly.' });
  }
}
