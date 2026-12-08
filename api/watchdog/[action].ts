import type { VercelRequest, VercelResponse } from '../_lib/types.js';
import {
  createAdminDatabase,
  createFarmerNotifications,
  createWhatsAppFarmerNotifications,
  dispatchWhatsAppOutboundMessages,
  ingestApprovedFeeds,
  requireOmulimiAdmin,
  requireWatchdogCron,
  runCarePlanFollowUps,
  runWeeklyFarmBriefings,
} from '../_lib/watchdog.js';

export const config = { maxDuration: 30 };

const CATEGORIES = ['threat', 'news', 'opportunity', 'market', 'research', 'environment'];
const SCOPES = ['global', 'national', 'region', 'district', 'local'];

const noStore = (res: VercelResponse) => {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('Pragma', 'no-cache');
};

function validApiBaseUrl(value: unknown, sourceKey: string) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const allowed: Record<string, string> = {
      nasa_eonet: 'eonet.gsfc.nasa.gov',
      uganda_dms_cap: 'wids.mwe.go.ug',
      fews_net: 'fdw.fews.net',
    };
  try {
    const url = new URL(value.trim());
    const expected = allowed[sourceKey];
    if (!expected || url.protocol !== 'https:' || url.hostname !== expected) return null;
    if (sourceKey === 'nasa_eonet' && url.pathname.replace(/\/$/, '') !== '/api/v3') return null;
    if (sourceKey === 'uganda_dms_cap' && url.pathname.replace(/\/$/, '') !== '/api/v1/cap/all') return null;
    if (sourceKey === 'fews_net' && url.pathname.replace(/\/$/, '') !== '/api/marketpricefacts') return null;
    return url.toString().replace(/\/$/, '');
  } catch {
    return null;
  }
}

function validFeedUrl(value: unknown, homepage: string) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const feed = new URL(value.trim());
    const home = new URL(homepage);
    if (feed.protocol !== 'https:' || !(feed.hostname === home.hostname || feed.hostname.endsWith('.' + home.hostname))) return null;
    return feed.toString();
  } catch {
    return null;
  }
}

async function ingest(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  const auth = await requireOmulimiAdmin(req);
  if (!auth.ok) return res.status(auth.status).json({ error: auth.error });
  try {
    const result = await ingestApprovedFeeds(createAdminDatabase());
    return res.status(200).json({
      ok: true,
      ...result,
      note: 'Collected feed entries remain unpublished until a reviewer verifies them.',
    });
  } catch (error) {
    console.error('Agricultural intelligence ingestion failed:', error instanceof Error ? error.message : 'Unknown error');
    return res.status(500).json({ error: 'The source collection run could not be completed.' });
  }
}

async function publish(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  const auth = await requireOmulimiAdmin(req);
  if (!auth.ok) return res.status(auth.status).json({ error: auth.error });
  const body = req.body && typeof req.body === 'object' ? req.body as Record<string, unknown> : {};
  const itemId = typeof body.itemId === 'string' ? body.itemId : '';
  if (!itemId) return res.status(400).json({ error: 'An intelligence item ID is required.' });
  const verificationNotes = typeof body.verificationNotes === 'string' ? body.verificationNotes.trim() : '';
  if (verificationNotes.length < 20 || verificationNotes.length > 1200) {
    return res.status(400).json({ error: 'Add verification notes (20–1,200 characters) before publishing.' });
  }
  if (typeof body.geographyScope !== 'string' || !SCOPES.includes(body.geographyScope)) {
    return res.status(400).json({ error: 'Choose the correct geographic coverage before publishing.' });
  }
  if (body.geographyScope === 'region' && typeof body.region !== 'string') {
    return res.status(400).json({ error: 'A region is required for a regional alert.' });
  }
  if ((body.geographyScope === 'district' || body.geographyScope === 'local') && typeof body.district !== 'string') {
    return res.status(400).json({ error: 'A district is required for district or local coverage.' });
  }
  if (body.geographyScope === 'local' && (typeof body.localArea !== 'string' || !body.localArea.trim())) {
    return res.status(400).json({ error: 'A village, parish or subcounty is required for local coverage.' });
  }
  if (body.category === 'opportunity' && (
    typeof body.expiresAt !== 'string' ||
    Number.isNaN(Date.parse(body.expiresAt)) ||
    Date.parse(body.expiresAt) <= Date.now()
  )) {
    return res.status(400).json({ error: 'A future closing or review date is required for opportunities.' });
  }

  try {
    const db = createAdminDatabase();
    const { data: item, error: readError } = await db.from('agri_intelligence_items')
      .select('*').eq('id', itemId).maybeSingle();
    if (readError) throw readError;
    if (!item) return res.status(404).json({ error: 'Intelligence item not found.' });
    if (!item.source_id) return res.status(400).json({ error: 'This item has no registered source and cannot be published.' });
    const { data: source, error: sourceError } = await db.from('agri_sources')
      .select('access_status').eq('id', item.source_id).maybeSingle();
    if (sourceError) throw sourceError;
    if (source?.access_status !== 'approved') {
      return res.status(403).json({ error: 'This source is not approved for Omulimi ingestion and publication.' });
    }

    const updates: Record<string, unknown> = {
      verification_status: 'verified',
      is_published: true,
      geography_scope: body.geographyScope,
      metadata: {
        ...(item.metadata || {}),
        reviewed_by: auth.userId,
        reviewed_at: new Date().toISOString(),
        verification_notes: verificationNotes,
        ...(typeof body.localArea === 'string' ? { local_area: body.localArea.trim().slice(0, 120) } : {}),
      },
    };
    if (typeof body.summary === 'string') updates.summary = body.summary.slice(0, 1200);
    if (typeof body.category === 'string' && CATEGORIES.includes(body.category)) updates.category = body.category;
    if (typeof body.geographyScope === 'string' && SCOPES.includes(body.geographyScope)) updates.geography_scope = body.geographyScope;
    if (typeof body.region === 'string') updates.region = body.region.slice(0, 100);
    if (typeof body.district === 'string') updates.district = body.district.slice(0, 100);
    if (typeof body.confidence === 'number' && body.confidence >= 0 && body.confidence <= 1) updates.confidence = body.confidence;
    if (typeof body.expiresAt === 'string' && !Number.isNaN(Date.parse(body.expiresAt))) {
      updates.expires_at = new Date(body.expiresAt).toISOString();
    }
    if (Array.isArray(body.affectedCrops)) {
      updates.affected_crops = body.affectedCrops.filter(value => typeof value === 'string').slice(0, 20);
    }
    if (Array.isArray(body.affectedLivestock)) {
      updates.affected_livestock = body.affectedLivestock.filter(value => typeof value === 'string').slice(0, 20);
    }

    const { data: published, error: updateError } = await db.from('agri_intelligence_items')
      .update(updates).eq('id', itemId).select('*').single();
    if (updateError) throw updateError;
    let whatsappDelivery = { queued: 0, sent: 0, failed: 0, skipped: 'not_attempted' as string | null };
    try {
      whatsappDelivery = await createWhatsAppFarmerNotifications(db, published);
    } catch (whatsappError) {
      console.error('WhatsApp alert dispatch failed after verified publication:', whatsappError instanceof Error ? whatsappError.message : 'Unknown error');
      whatsappDelivery = { queued: 0, sent: 0, failed: 1, skipped: 'dispatch_error' };
    }
    const notificationsCreated = await createFarmerNotifications(db, published);
    return res.status(200).json({ ok: true, itemId, notificationsCreated, whatsappDelivery, published: true });
  } catch (error) {
    console.error('Could not publish agricultural intelligence item:', error instanceof Error ? error.message : 'Unknown error');
    return res.status(500).json({ error: 'The item could not be published. Check the source and farm matching data.' });
  }
}

async function review(req: VercelRequest, res: VercelResponse) {
  noStore(res);
  if (req.method !== 'GET' && req.method !== 'PATCH') {
    res.setHeader('Allow', 'GET, PATCH');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  const auth = await requireOmulimiAdmin(req);
  if (!auth.ok) return res.status(auth.status).json({ error: auth.error });

  try {
    const db = createAdminDatabase();
    if (req.method === 'GET') {
      const [sources, items] = await Promise.all([
        db.from('agri_sources')
          .select('id,source_key,name,source_kind,homepage_url,feed_url,api_base_url,access_method,access_status,commercial_use_notes,enabled,last_checked_at,last_success_at,last_error')
          .order('name'),
        db.from('agri_intelligence_items')
          .select('id,source_id,source_name,title,summary,canonical_url,category,geography_scope,country_code,region,district,affected_crops,affected_livestock,published_at,retrieved_at,verification_status,evidence_type,expires_at,confidence,metadata,created_at')
          .eq('is_published', false).in('verification_status', ['unverified', 'corroborating'])
          .order('published_at', { ascending: false, nullsFirst: false }).limit(100),
      ]);
      if (sources.error) throw sources.error;
      if (items.error) throw items.error;
      return res.status(200).json({ sources: sources.data || [], items: items.data || [] });
    }

    const body = req.body && typeof req.body === 'object' ? req.body as Record<string, unknown> : {};
    if (body.action === 'update-source') {
      const sourceId = typeof body.sourceId === 'string' ? body.sourceId : '';
      if (!sourceId) return res.status(400).json({ error: 'A source ID is required.' });
      const { data: source, error: readError } = await db.from('agri_sources')
        .select('id,homepage_url,source_key,access_method,access_status,commercial_use_notes,feed_url,api_base_url')
        .eq('id', sourceId).maybeSingle();
      if (readError) throw readError;
      if (!source) return res.status(404).json({ error: 'Source not found.' });

      const accessStatus = typeof body.accessStatus === 'string' ? body.accessStatus : undefined;
      if (accessStatus && !['review_required', 'permission_pending', 'approved', 'blocked'].includes(accessStatus)) {
        return res.status(400).json({ error: 'Invalid source permission status.' });
      }
      const feedUrl = body.feedUrl === undefined ? undefined : validFeedUrl(body.feedUrl, source.homepage_url);
      const apiBaseUrl = body.apiBaseUrl === undefined ? undefined : validApiBaseUrl(body.apiBaseUrl, source.source_key);
      if (body.apiBaseUrl !== undefined && body.apiBaseUrl !== '' && !apiBaseUrl) {
        return res.status(400).json({ error: 'API base URL is not an approved official endpoint for this source.' });
      }
      if (body.feedUrl !== undefined && body.feedUrl !== '' && !feedUrl) {
        return res.status(400).json({ error: 'Feed URL must use HTTPS and belong to the registered publisher domain.' });
      }
      const requestedEnabled = typeof body.enabled === 'boolean' ? body.enabled : undefined;
      const nextStatus = accessStatus || source.access_status;
      const permissionNotes = typeof body.commercialUseNotes === 'string'
        ? body.commercialUseNotes.trim() : (source.commercial_use_notes || '');
      if ((accessStatus === 'approved' || requestedEnabled === true) && permissionNotes.length < 15) {
        return res.status(400).json({ error: 'Record the open-data licence or publisher permission basis (at least 15 characters) before approving or enabling this source.' });
      }
      if (requestedEnabled && (nextStatus ? nextStatus !== 'approved' : accessStatus !== 'approved')) {
        if (nextStatus !== 'approved') {
          return res.status(403).json({ error: 'Approve the source access terms before enabling collection.' });
        }
      }
      const update: Record<string, unknown> = {};
      if (accessStatus) update.access_status = accessStatus;
      if (body.feedUrl !== undefined) update.feed_url = feedUrl || null;
      if (body.apiBaseUrl !== undefined) update.api_base_url = apiBaseUrl || null;
      if (typeof body.commercialUseNotes === 'string') update.commercial_use_notes = body.commercialUseNotes.trim().slice(0, 1200);
      if (requestedEnabled !== undefined) {
        const configured = source.access_method === 'rss'
          ? (feedUrl || (body.feedUrl === undefined && source.feed_url))
          : (apiBaseUrl || (body.apiBaseUrl === undefined && source.api_base_url));
        update.enabled = requestedEnabled && nextStatus === 'approved' && Boolean(configured);
      }
      if (accessStatus && accessStatus !== 'approved') update.enabled = false;
      const { data, error } = await db.from('agri_sources').update(update).eq('id', sourceId)
        .select('id,source_key,name,source_kind,homepage_url,feed_url,api_base_url,access_method,access_status,commercial_use_notes,enabled,last_checked_at,last_success_at,last_error')
        .single();
      if (error) throw error;
      await db.from('admin_audit_logs').insert({
        actor_user_id: auth.userId,
        action: 'watchdog_source_updated',
        target_type: 'agri_source',
        target_id: sourceId,
        details: { access_status: update.access_status, enabled: update.enabled, feed_url_changed: body.feedUrl !== undefined },
      });
      return res.status(200).json({ ok: true, source: data });
    }
    return res.status(400).json({ error: 'Unknown review action.' });
  } catch (error) {
    console.error('Watchdog review request failed:', error instanceof Error ? error.message : 'Unknown error');
    return res.status(500).json({ error: 'The Watchdog review request could not be completed.' });
  }
}

async function runFollowUps(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret || req.headers.authorization !== `Bearer ${cronSecret}`) {
    return res.status(401).json({ error: 'Scheduled task authentication failed.' });
  }
  try {
    const db = createAdminDatabase();
    const authorised = await requireWatchdogCron(req, db);
    if (!authorised) return res.status(401).json({ error: 'Scheduled task authentication failed.' });
    const result = await runCarePlanFollowUps(db);
    return res.status(200).json({ ok: true, ...result });
  } catch (error) {
    console.error('Kato proactive care follow-up run failed:', error instanceof Error ? error.message : 'Unknown error');
    return res.status(500).json({ error: 'The scheduled care follow-up run could not be completed.' });
  }
}


async function runWhatsAppDispatch(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret || req.headers.authorization !== `Bearer ${cronSecret}`) {
    return res.status(401).json({ error: 'Scheduled task authentication failed.' });
  }
  try {
    const db = createAdminDatabase();
    const authorised = await requireWatchdogCron(req, db);
    if (!authorised) return res.status(401).json({ error: 'Scheduled task authentication failed.' });
    const result = await dispatchWhatsAppOutboundMessages(db, 20);
    return res.status(200).json({ ok: true, ...result });
  } catch (error) {
    console.error('WhatsApp outbound dispatch failed:', error instanceof Error ? error.message : 'Unknown error');
    return res.status(500).json({ error: 'The WhatsApp dispatch run could not be completed.' });
  }
}

async function runWeeklyBriefings(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret || req.headers.authorization !== `Bearer ${cronSecret}`) {
    return res.status(401).json({ error: 'Scheduled task authentication failed.' });
  }
  try {
    const db = createAdminDatabase();
    const authorised = await requireWatchdogCron(req, db);
    if (!authorised) return res.status(401).json({ error: 'Scheduled task authentication failed.' });
    const result = await runWeeklyFarmBriefings(db);
    return res.status(200).json({ ok: true, ...result });
  } catch (error) {
    console.error('Kato weekly farm briefing run failed:', error instanceof Error ? error.message : 'Unknown error');
    return res.status(500).json({ error: 'The weekly farm briefing run could not be completed.' });
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const route = typeof req.query.action === 'string'
    ? req.query.action
    : Array.isArray(req.query.action) ? req.query.action[0] : '';

  switch (route) {
    case 'ingest':
      return ingest(req, res);
    case 'publish':
      return publish(req, res);
    case 'review':
      return review(req, res);
    case 'run-followups':
      return runFollowUps(req, res);
    case 'run-whatsapp-dispatch':
      return runWhatsAppDispatch(req, res);
    case 'briefing':
    case 'run-weekly-briefings':
      return runWeeklyBriefings(req, res);
    default:
      return res.status(404).json({ error: 'Watchdog endpoint not found.' });
  }
}
