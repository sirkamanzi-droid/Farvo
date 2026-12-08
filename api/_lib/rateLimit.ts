import { createHash } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import type { VercelRequest, VercelResponse } from '@vercel/node';

type RateLimitOptions = {
  scope: string;
  identity?: string;
  limit: number;
  windowSeconds: number;
};

/**
 * Database-backed fixed-window limiter. The identity is hashed before it is
 * stored; no IP address, email address, or user ID is persisted in the table.
 * Fail closed if the limiter cannot reach its private service-role RPC.
 */
export async function enforceApiRateLimit(
  req: VercelRequest,
  res: VercelResponse,
  options: RateLimitOptions,
): Promise<boolean> {
  res.setHeader('Cache-Control', 'no-store');
  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
  if (!supabaseUrl || !serviceKey) {
    console.error('API rate limiter is not configured.');
    res.setHeader('Cache-Control', 'no-store');
    res.status(503).json({ error: 'This service is temporarily unavailable. Please try again shortly.' });
    return false;
  }

  const forwarded = req.headers['x-forwarded-for'];
  const forwardedIp = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  const realIp = req.headers['x-real-ip'];
  const realIpValue = Array.isArray(realIp) ? realIp[0] : realIp;
  const identity = options.identity?.trim() || (typeof forwardedIp === 'string' ? forwardedIp.split(',')[0].trim() : '') || (typeof realIpValue === 'string' ? realIpValue.trim() : '') || 'unknown-client';
  if (!identity || !options.scope || !Number.isInteger(options.limit) || options.limit < 1 ||
      !Number.isInteger(options.windowSeconds) || options.windowSeconds < 1) {
    res.status(503).json({ error: 'This service is temporarily unavailable. Please try again shortly.' });
    return false;
  }

  const bucketKey = createHash('sha256')
    .update(options.scope + ':' + identity)
    .digest('hex');
  try {
    const db = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await db.rpc('consume_api_rate_limit', {
      p_bucket_key: bucketKey,
      p_limit: options.limit,
      p_window_seconds: options.windowSeconds,
    });
    if (error || !Array.isArray(data) || !data[0]) {
      console.error('API rate limiter database check failed:', error?.code || 'empty_result');
      res.setHeader('Cache-Control', 'no-store');
      res.status(503).json({ error: 'This service is temporarily unavailable. Please try again shortly.' });
      return false;
    }

    const result = data[0] as { allowed?: boolean; remaining?: number; reset_at?: string };
    if (typeof result.allowed !== 'boolean') {
      res.status(503).json({ error: 'This service is temporarily unavailable. Please try again shortly.' });
      return false;
    }
    const parsedResetAt = result.reset_at ? Date.parse(result.reset_at) : Number.NaN;
    const resetAt = Number.isFinite(parsedResetAt) ? parsedResetAt : Date.now() + options.windowSeconds * 1000;
    const retryAfter = Math.max(1, Math.ceil((resetAt - Date.now()) / 1000));
    res.setHeader('RateLimit-Limit', String(options.limit));
    res.setHeader('RateLimit-Remaining', String(Math.max(0, Number(result.remaining) || 0)));
    res.setHeader('RateLimit-Reset', String(Math.ceil(resetAt / 1000)));
    if (!result.allowed) {
      res.setHeader('Retry-After', String(retryAfter));
      res.setHeader('Cache-Control', 'no-store');
      res.status(429).json({ error: 'You have made too many requests. Please wait a little and try again.' });
      return false;
    }
    return true;
  } catch (error) {
    console.error('API rate limiter failed:', error instanceof Error ? error.name : 'UnknownError');
    res.setHeader('Cache-Control', 'no-store');
    res.status(503).json({ error: 'This service is temporarily unavailable. Please try again shortly.' });
    return false;
  }
}
