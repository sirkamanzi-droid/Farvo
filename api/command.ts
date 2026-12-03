import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient } from '@supabase/supabase-js';
import { buildGuidanceQualitySignals } from './_lib/farmFeedback.js';
import { buildIntelligenceMonitoring } from './_lib/intelligenceMonitoring.js';

const fail = (res: VercelResponse, status: number, message: string) => res.status(status).json({ error: message });
const noStore = (res: VercelResponse) => { res.setHeader('Cache-Control', 'no-store, max-age=0'); res.setHeader('Pragma', 'no-cache'); };

export default async function handler(req: VercelRequest, res: VercelResponse) {
  noStore(res);
  const url = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const publishable = process.env.VITE_SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_PUBLISHABLE_KEY;
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;

  // Public endpoint exposes only the current farmer-facing announcement.
  if (req.method === 'GET' && req.query.view === 'public-config') {
    if (!url || !secret) return res.status(200).json({ announcement: '' });
    const db = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await db.from('admin_settings').select('value').eq('key', 'command_centre').maybeSingle();
    if (error) return res.status(200).json({ announcement: '' });
    const value = data?.value as { announcement?: unknown } | null;
    return res.status(200).json({ announcement: typeof value?.announcement === 'string' ? value.announcement.slice(0, 240) : '' });
  }

  if (req.method !== 'GET' && req.method !== 'PATCH') {
    res.setHeader('Allow', 'GET, PATCH');
    return fail(res, 405, 'Method not allowed.');
  }
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  const adminId = process.env.OMULIMI_ADMIN_USER_ID;
  if (!token || !url || !publishable) return fail(res, 401, 'Sign in to continue.');
  if (!secret || !adminId) return fail(res, 503, 'Command Centre server configuration is incomplete.');

  // Verify the Supabase JWT and exact immutable Auth user ID before using service-role access.
  const auth = createClient(url, publishable, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: authData, error: authError } = await auth.auth.getUser(token);
  if (authError || !authData.user) return fail(res, 401, 'Your session is invalid. Sign in again.');
  if (authData.user.id !== adminId) return fail(res, 403, 'This account is not authorised to use Command Centre.');
  const { data: claimsData, error: claimsError } = await auth.auth.getClaims(token);
  if (claimsError || claimsData?.claims?.aal !== 'aal2') {
    return res.status(403).json({ error: 'Complete your authenticator verification to access Command Centre.', code: 'MFA_REQUIRED' });
  }

  const db = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });
  const audit = async (action: string, targetType: string, targetId: string | null, details: Record<string, unknown>) => {
    const { error } = await db.from('admin_audit_logs').insert({
      actor_user_id: authData.user.id, action, target_type: targetType, target_id: targetId, details,
    });
    if (error) throw error;
  };

  try {
    if (req.method === 'GET') {
      const view = typeof req.query.view === 'string' ? req.query.view : 'overview';
      if (view === 'overview') {
        const [farmers, cooperatives, farms, soils, chats, recent] = await Promise.all([
          db.from('profiles').select('*', { count: 'exact', head: true }),
          db.from('cooperatives').select('*', { count: 'exact', head: true }),
          db.from('farms').select('*', { count: 'exact', head: true }),
          db.from('soil_assessments').select('*', { count: 'exact', head: true }),
          db.from('kato_conversations').select('*', { count: 'exact', head: true }),
          db.from('profiles').select('id,full_name,farmer_code,cooperative_id,created_at').order('created_at', { ascending: false }).limit(8),
        ]);
        const error = [farmers, cooperatives, farms, soils, chats, recent].find(result => result.error)?.error;
        if (error) throw error;
        return res.status(200).json({
          counts: { farmers: farmers.count || 0, cooperatives: cooperatives.count || 0, farms: farms.count || 0, soilAssessments: soils.count || 0, katoConversations: chats.count || 0 },
          recentFarmers: recent.data || [],
        });
      }
      if (view === 'farmers') {
        const [profiles, coops] = await Promise.all([
          db.from('profiles').select('id,full_name,farmer_code,cooperative_id,created_at').order('created_at', { ascending: false }).limit(250),
          db.from('cooperatives').select('id,name'),
        ]);
        if (profiles.error) throw profiles.error;
        if (coops.error) throw coops.error;
        const names = new Map((coops.data || []).map(item => [item.id, item.name]));
        return res.status(200).json({ farmers: (profiles.data || []).map(item => ({ ...item, cooperativeName: names.get(item.cooperative_id) || 'Unavailable' })) });
      }
      if (view === 'cooperatives') {
        const [coops, profiles] = await Promise.all([
          db.from('cooperatives').select('id,name,is_active,created_at').order('created_at', { ascending: false }),
          db.from('profiles').select('cooperative_id'),
        ]);
        if (coops.error) throw coops.error;
        if (profiles.error) throw profiles.error;
        const counts = new Map<string, number>();
        for (const profile of profiles.data || []) counts.set(profile.cooperative_id, (counts.get(profile.cooperative_id) || 0) + 1);
        return res.status(200).json({ cooperatives: (coops.data || []).map(item => ({ ...item, farmerCount: counts.get(item.id) || 0 })) });
      }
      if (view === 'settings') {
        const { data, error } = await db.from('admin_settings').select('value').eq('key', 'command_centre').maybeSingle();
        if (error) throw error;
        return res.status(200).json({ settings: data?.value || { announcement: '' } });
      }
      if (view === 'activity') {
        const { data, error } = await db.from('admin_audit_logs').select('id,action,target_type,target_id,details,created_at').order('created_at', { ascending: false }).limit(100);
        if (error) throw error;
        return res.status(200).json({ activity: data || [] });
      }
      if (view === 'monitoring') {
        const { data: farms, error: farmsError } = await db.from('farms')
          .select('id,label,district_name,subcounty,location_verification_status')
          .order('created_at', { ascending: false }).limit(500);
        if (farmsError) throw farmsError;
        const farmRows = farms || [];
        if (!farmRows.length) return res.status(200).json(buildIntelligenceMonitoring([], [], [], []));
        const farmIds = farmRows.map(farm => farm.id);
        const [crops, soils, plans] = await Promise.all([
          db.from('farm_crops').select('id,farm_id,crop_name,planting_date,growth_stage').in('farm_id', farmIds).eq('is_active', true).limit(5000),
          db.from('soil_assessments').select('farm_id,created_at').in('farm_id', farmIds).order('created_at', { ascending: false }).limit(5000),
          db.from('crop_care_plans').select('id,farm_id,crop_name,issue_name,status,next_review_at').in('farm_id', farmIds).limit(5000),
        ]);
        const failure = [crops, soils, plans].find(result => result.error)?.error;
        if (failure) throw failure;
        const monitoring = buildIntelligenceMonitoring(farmRows, crops.data || [], soils.data || [], plans.data || []);
        const { data: resolutions, error: resolutionError } = await db.from('admin_audit_logs')
          .select('target_id,action,details,created_at')
          .eq('target_type', 'intelligence_monitoring_signal')
          .order('created_at', { ascending: false }).limit(2000);
        if (resolutionError) throw resolutionError;
        const latestResolution = new Map<string, Record<string, any>>();
        for (const entry of resolutions || []) {
          if (entry.target_id && !latestResolution.has(entry.target_id)) latestResolution.set(entry.target_id, entry);
        }
        const signals = monitoring.signals.map(signal => {
          const entry = latestResolution.get(signal.id);
          const details = entry?.details && typeof entry.details === 'object' ? entry.details as Record<string, unknown> : {};
          const resolved = entry?.action === 'resolved_intelligence_monitoring_signal';
          return { ...signal, resolutionStatus: resolved ? 'resolved' : 'open', resolutionNote: typeof details.note === 'string' ? details.note : '', resolvedAt: resolved ? entry?.created_at || null : null };
        });
        return res.status(200).json({ ...monitoring, signals });
      }
      if (view === 'feedback') {
        const { data: reports, error: reportError } = await db.from('farm_events')
          .select('id,user_id,farm_id,occurred_at,payload')
          .eq('event_type', 'follow_up').eq('source', 'farmer')
          .filter('payload->>kind', 'eq', 'farm_guidance_feedback')
          .order('occurred_at', { ascending: false }).limit(150);
        if (reportError) throw reportError;
        const rows = reports || [];
        if (!rows.length) return res.status(200).json({ feedback: [] });
        const farmIds = [...new Set(rows.map(row => row.farm_id).filter(Boolean))];
        const userIds = [...new Set(rows.map(row => row.user_id).filter(Boolean))];
        const [farms, profiles] = await Promise.all([
          db.from('farms').select('id,label,district_name').in('id', farmIds),
          db.from('profiles').select('id,full_name,farmer_code').in('id', userIds),
        ]);
        const failure = [farms, profiles].find(result => result.error)?.error;
        if (failure) throw failure;
        const farmById = new Map((farms.data || []).map(item => [item.id, item]));
        const profileById = new Map((profiles.data || []).map(item => [item.id, item]));
        const validOutcomes = ['improved', 'unchanged', 'worsened', 'unsure'];
        const feedback = rows.flatMap(row => {
          const payload = row.payload && typeof row.payload === 'object' && !Array.isArray(row.payload) ? row.payload as Record<string, unknown> : {};
          if (!validOutcomes.includes(String(payload.outcome))) return [];
          const profile = profileById.get(row.user_id);
          const farm = farmById.get(row.farm_id);
          return [{
            id: row.id, farmerId: row.user_id, carePlanId: typeof payload.care_plan_id === 'string' ? payload.care_plan_id : null,
            farmer: profile?.full_name || 'Farmer', farmerCode: profile?.farmer_code || null,
            farm: farm?.label || 'Farm', district: farm?.district_name || null,
            crop: typeof payload.crop === 'string' ? payload.crop.slice(0, 80) : 'Crop not specified',
            issue: typeof payload.issue === 'string' ? payload.issue.slice(0, 120) : 'Care plan',
            outcome: payload.outcome, occurredAt: row.occurred_at,
          }];
        });
        const qualitySignals = buildGuidanceQualitySignals(rows);
        return res.status(200).json({ feedback, qualitySignals });
      }
      if (view === 'support') {
        const { data: requests, error: requestError } = await db.from('farm_events')
          .select('id,user_id,farm_id,occurred_at,payload')
          .eq('event_type', 'follow_up').eq('source', 'farmer')
          .filter('payload->>kind', 'eq', 'farm_decision_response')
          .filter('payload->>action', 'eq', 'needs_help')
          .order('occurred_at', { ascending: false }).limit(100);
        if (requestError) throw requestError;
        const rows = requests || [];
        if (!rows.length) return res.status(200).json({ requests: [] });
        const ids = rows.map(row => row.id);
        const farmIds = [...new Set(rows.map(row => row.farm_id).filter(Boolean))];
        const userIds = [...new Set(rows.map(row => row.user_id).filter(Boolean))];
        const [updates, farms, profiles] = await Promise.all([
          db.from('farm_events').select('related_event_id,occurred_at,payload').in('related_event_id', ids).eq('source', 'agronomist').order('occurred_at', { ascending: false }),
          db.from('farms').select('id,label,district_name,subcounty').in('id', farmIds),
          db.from('profiles').select('id,full_name,farmer_code').in('id', userIds),
        ]);
        const failure = [updates, farms, profiles].find(result => result.error)?.error;
        if (failure) throw failure;
        const latest = new Map<string, Record<string, any>>();
        for (const update of updates.data || []) {
          if (update.related_event_id && !latest.has(update.related_event_id)) latest.set(update.related_event_id, update);
        }
        const farmById = new Map((farms.data || []).map(item => [item.id, item]));
        const profileById = new Map((profiles.data || []).map(item => [item.id, item]));
        return res.status(200).json({ requests: rows.map(row => {
          const payload = row.payload && typeof row.payload === 'object' && !Array.isArray(row.payload) ? row.payload as Record<string, unknown> : {};
          const update = latest.get(row.id);
          const updatePayload = update?.payload && typeof update.payload === 'object' && !Array.isArray(update.payload) ? update.payload as Record<string, unknown> : {};
          return {
            id: row.id, userId: row.user_id, farmId: row.farm_id, occurredAt: row.occurred_at,
            title: typeof payload.priority_title === 'string' ? payload.priority_title.slice(0, 180) : 'Farm support requested',
            crop: typeof payload.crop === 'string' ? payload.crop.slice(0, 80) : null,
            farmer: profileById.get(row.user_id)?.full_name || 'Farmer',
            farmerCode: profileById.get(row.user_id)?.farmer_code || null,
            farm: farmById.get(row.farm_id)?.label || 'Farm',
            district: farmById.get(row.farm_id)?.district_name || null,
            subcounty: farmById.get(row.farm_id)?.subcounty || null,
            status: ['investigating', 'guidance_sent', 'resolved'].includes(String(updatePayload.status)) ? updatePayload.status : 'open',
            updatedAt: update?.occurred_at || null,
            note: typeof updatePayload.note === 'string' ? updatePayload.note.slice(0, 500) : '',
          };
        }) });
      }
      return fail(res, 400, 'Unknown Command Centre view.');
    }

    const body = req.body && typeof req.body === 'object' ? req.body as Record<string, unknown> : {};
    if (body.action === 'update-announcement') {
      if (typeof body.announcement !== 'string' || body.announcement.length > 240) return fail(res, 400, 'Announcement must be 240 characters or fewer.');
      const { data: current, error: readError } = await db.from('admin_settings').select('value').eq('key', 'command_centre').maybeSingle();
      if (readError) throw readError;
      const announcement = body.announcement.trim();
      const currentValue = current?.value && typeof current.value === 'object' ? current.value as Record<string, unknown> : {};
      const { error } = await db.from('admin_settings').upsert({ key: 'command_centre', value: { ...currentValue, announcement }, updated_by: authData.user.id, updated_at: new Date().toISOString() });
      if (error) throw error;
      await audit('updated_announcement', 'app_settings', 'command_centre', { announcementLength: announcement.length });
      return res.status(200).json({ success: true, announcement });
    }
    if (body.action === 'update-farm-support') {
      const requestId = typeof body.requestId === 'string' ? body.requestId.trim() : '';
      const status = typeof body.status === 'string' ? body.status : '';
      const note = typeof body.note === 'string' ? body.note.trim().slice(0, 500) : '';
      if (!requestId || requestId.length > 100 || !['investigating', 'guidance_sent', 'resolved'].includes(status)) {
        return fail(res, 400, 'A valid support request and status are required.');
      }
      const { data: request, error: requestError } = await db.from('farm_events')
        .select('id,user_id,farm_id,payload').eq('id', requestId)
        .eq('event_type', 'follow_up').eq('source', 'farmer').maybeSingle();
      if (requestError) throw requestError;
      const payload = request?.payload && typeof request.payload === 'object' && !Array.isArray(request.payload) ? request.payload as Record<string, unknown> : {};
      if (!request || payload.kind !== 'farm_decision_response' || payload.action !== 'needs_help') {
        return fail(res, 404, 'That support request could not be found.');
      }
      const occurredAt = new Date().toISOString();
      const { error: insertError } = await db.from('farm_events').insert({
        user_id: request.user_id, farm_id: request.farm_id, event_type: 'follow_up', source: 'agronomist',
        occurred_at: occurredAt, related_event_id: request.id,
        payload: { kind: 'farm_support_update', status, note, updated_by: authData.user.id },
        idempotency_key: `farm-support-${request.id}-${status}-${Date.now()}`,
      });
      if (insertError) throw insertError;
      await audit('updated_farm_support_request', 'farm_support_request', request.id, { status, noteLength: note.length });
      return res.status(200).json({ success: true, requestId, status, updatedAt: occurredAt });
    }
    if (body.action === 'update-monitoring-signal') {
      const signalId = typeof body.signalId === 'string' ? body.signalId.trim() : '';
      const status = typeof body.status === 'string' ? body.status : '';
      const note = typeof body.note === 'string' ? body.note.trim().slice(0, 500) : '';
      if (!signalId || signalId.length > 220 || !['open', 'resolved'].includes(status)) {
        return fail(res, 400, 'A valid monitoring signal and status are required.');
      }
      const { data: farms, error: farmsError } = await db.from('farms')
        .select('id,label,district_name,subcounty,location_verification_status')
        .order('created_at', { ascending: false }).limit(500);
      if (farmsError) throw farmsError;
      const farmRows = farms || [];
      if (!farmRows.length) return fail(res, 404, 'Monitoring signal not found.');
      const farmIds = farmRows.map(farm => farm.id);
      const [crops, soils, plans] = await Promise.all([
        db.from('farm_crops').select('id,farm_id,crop_name,planting_date,growth_stage').in('farm_id', farmIds).eq('is_active', true).limit(5000),
        db.from('soil_assessments').select('farm_id,created_at').in('farm_id', farmIds).order('created_at', { ascending: false }).limit(5000),
        db.from('crop_care_plans').select('id,farm_id,crop_name,issue_name,status,next_review_at').in('farm_id', farmIds).limit(5000),
      ]);
      const queryFailure = [crops, soils, plans].find(result => result.error)?.error;
      if (queryFailure) throw queryFailure;
      const currentSignals = buildIntelligenceMonitoring(farmRows, crops.data || [], soils.data || [], plans.data || []).signals;
      if (!currentSignals.some(signal => signal.id === signalId)) return fail(res, 404, 'This monitoring signal is no longer active. Refresh the queue.');
      const action = status === 'resolved' ? 'resolved_intelligence_monitoring_signal' : 'reopened_intelligence_monitoring_signal';
      const occurredAt = new Date().toISOString();
      const { error: logError } = await db.from('admin_audit_logs').insert({
        actor_user_id: authData.user.id, action, target_type: 'intelligence_monitoring_signal',
        target_id: signalId, details: { status, note },
      });
      if (logError) throw logError;
      return res.status(200).json({ success: true, signalId, status, note, updatedAt: occurredAt });
    }
    if (body.action === 'set-cooperative-status') {
      if (typeof body.cooperativeId !== 'string' || typeof body.isActive !== 'boolean') return fail(res, 400, 'A cooperative and valid status are required.');
      const { data, error } = await db.from('cooperatives').update({ is_active: body.isActive }).eq('id', body.cooperativeId).select('id,name,is_active').maybeSingle();
      if (error) throw error;
      if (!data) return fail(res, 404, 'Cooperative not found.');
      await audit(body.isActive ? 'activated_cooperative' : 'deactivated_cooperative', 'cooperative', data.id, { name: data.name, isActive: data.is_active });
      return res.status(200).json({ success: true, cooperative: data });
    }
    return fail(res, 400, 'Unknown Command Centre action.');
  } catch (error) {
    console.error('Command Centre request failed:', error instanceof Error ? error.message : 'Unknown error');
    return fail(res, 500, 'The request could not be completed. Please try again.');
  }
}
