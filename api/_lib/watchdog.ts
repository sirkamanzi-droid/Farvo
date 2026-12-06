import type { VercelRequest } from '@vercel/node';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { createHash } from 'node:crypto';
import { sendWhatsAppTemplate } from './whatsapp.js';

export function createAdminDatabase() {
  const url = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
  if (!url || !secret) throw new Error('Watchdog server configuration is incomplete.');
  return createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });
}

export async function requireOmulimiAdmin(req: VercelRequest) {
  const url = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_PUBLISHABLE_KEY;
  const adminId = process.env.OMULIMI_ADMIN_USER_ID;
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!url || !key || !adminId || !token) return { ok: false as const, status: 401, error: 'Sign in to continue.' };
  const auth = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await auth.auth.getUser(token);
  if (error || !data.user) return { ok: false as const, status: 401, error: 'Your session is invalid. Sign in again.' };
  if (data.user.id !== adminId) return { ok: false as const, status: 403, error: 'This account is not authorised.' };
  const { data: claims, error: claimsError } = await auth.auth.getClaims(token);
  if (claimsError || claims?.claims?.aal !== 'aal2') return { ok: false as const, status: 403, error: 'Complete authenticator verification to continue.' };
  return { ok: true as const, userId: data.user.id };
}

function decodeXml(value: string) {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
}

function textTag(xml: string, tag: string) {
  const match = xml.match(new RegExp(`<(?:[\\w.-]+:)?${tag}\\b[^>]*>([\\s\\S]*?)<\\/(?:[\\w.-]+:)?${tag}\\s*>`, 'i'));
  return match ? decodeXml(match[1]).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : '';
}

function entryLink(xml: string) {
  const atom = xml.match(/<(?:[\w.-]+:)?link\b[^>]*href=["']([^"']+)["'][^>]*>/i);
  if (atom?.[1]) return decodeXml(atom[1]).trim();
  return textTag(xml, 'link');
}

function plainSummary(value: string) {
  return decodeXml(value.replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 500);
}

function classify(title: string, summary: string): 'threat' | 'news' | 'opportunity' | 'market' | 'research' | 'environment' {
  const text = `${title} ${summary}`.toLowerCase();
  if (/grant|funding|call for applications|training|workshop|subsid|scholarship|buyer|market access|programme opportunity/.test(text)) return 'opportunity';
  if (/outbreak|epidemic|pest|locust|disease|flood|drought|invasion|crop failure/.test(text)) return 'threat';
  if (/market price|commodity price|farm-gate price|trade price|price update/.test(text)) return 'market';
  if (/research|study finds|new variety|new breed|trial results|scientists|discovery/.test(text)) return 'research';
  if (/climate|rainfall|weather|temperature|vegetation|soil moisture|environment/.test(text)) return 'environment';
  return 'news';
}

const CROP_TERMS: Record<string, string[]> = {
  maize: ['maize','corn'], beans: ['beans','bean'], coffee: ['coffee'], banana: ['banana','matooke'],
  tomato: ['tomato'], potato: ['potato'], cassava: ['cassava'], rice: ['rice'],
};
const LIVESTOCK_TERMS: Record<string, string[]> = {
  cattle: ['cattle','cow','cows','beef','dairy'], goats: ['goat','goats'], sheep: ['sheep'],
  poultry: ['poultry','chicken','chickens','broiler','layer'], pigs: ['pig','pigs','swine'],
  fish: ['fish','aquaculture'], rabbits: ['rabbit','rabbits'],
};

function detectAssets(text: string) {
  const lower = text.toLowerCase();
  return {
    crops: Object.entries(CROP_TERMS).filter(([, terms]) => terms.some(term => lower.includes(term))).map(([name]) => name),
    livestock: Object.entries(LIVESTOCK_TERMS).filter(([, terms]) => terms.some(term => lower.includes(term))).map(([name]) => name),
  };
}

function feedEntries(xml: string) {
  const matches = [...xml.matchAll(/<(item|entry)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi)];
  return matches.slice(0, 40).map(match => {
    const body = match[2];
    const title = textTag(body, 'title');
    const summary = plainSummary(textTag(body, 'description') || textTag(body, 'summary') || textTag(body, 'content'));
    const url = entryLink(body);
    const dateText = textTag(body, 'pubDate') || textTag(body, 'published') || textTag(body, 'updated');
    const parsedDate = dateText ? new Date(dateText) : null;
    return { title, summary, url, publishedAt: parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate.toISOString() : null };
  }).filter(item => item.title.length >= 5 && item.url);
}

function normalizedUrl(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:') return null;
    url.hash = '';
    url.searchParams.sort();
    return url.toString();
  } catch { return null; }
}

function allowedFeedUrl(feedUrl: string, homepageUrl: string) {
  try {
    const feed = new URL(feedUrl);
    const home = new URL(homepageUrl);
    return feed.protocol === 'https:' && (feed.hostname === home.hostname || feed.hostname.endsWith(`.${home.hostname}`));
  } catch { return false; }
}


async function ingestNasaEonet(db: SupabaseClient) {
  const { data: source, error } = await db.from('agri_sources').select('id,api_base_url,access_status,enabled').eq('source_key','nasa_eonet').maybeSingle();
  if (error) throw error;
  if (!source || !source.enabled || source.access_status !== 'approved' || !source.api_base_url) return { checked:0, inserted:0, duplicates:0, failed:0 };
  const base = new URL(source.api_base_url);
  if (base.protocol !== 'https:' || base.hostname !== 'eonet.gsfc.nasa.gov' || base.pathname.replace(/\/$/,'') !== '/api/v3') throw new Error('NASA EONET API base URL is not an approved endpoint.');
  const endpoint = new URL('/api/v3/events',base.origin);
  endpoint.searchParams.set('status','open'); endpoint.searchParams.set('days','30'); endpoint.searchParams.set('limit','100');
  const controller = new AbortController(); const timeout = setTimeout(()=>controller.abort(),12000);
  try {
    const response = await fetch(endpoint,{headers:{Accept:'application/json','User-Agent':'Omulimi-Agricultural-Intelligence/1.0 (+https://omulimiapp.vercel.app)'},signal:controller.signal});
    if (!response.ok) throw new Error(`NASA EONET returned HTTP ${response.status}.`);
    const payload = await response.json() as {events?:Array<Record<string,any>>};
    const events = Array.isArray(payload.events)?payload.events:[];
    let inserted=0,duplicates=0;
    for (const event of events) {
      const title=typeof event.title==='string'?event.title.trim():'';
      if(title.length<5||!event.id) continue;
      const canonicalUrl=typeof event.link==='string'&&event.link.startsWith('https://')?event.link:`https://eonet.gsfc.nasa.gov/api/v3/events/${encodeURIComponent(String(event.id))}`;
      const description=typeof event.description==='string'?event.description.slice(0,500):'';
      const categoryNames=Array.isArray(event.categories)?event.categories.map((c:any)=>String(c.title||c.id||'')).filter(Boolean):[];
      const geometry=Array.isArray(event.geometry)?event.geometry.slice(-5).map((g:any)=>({date:g.date||null,type:g.type||null,coordinates:g.coordinates||null})):[];
      const assets=detectAssets(`${title} ${description} ${categoryNames.join(' ')}`);
      const dedupeKey=createHash('sha256').update(`nasa-eonet:${String(event.id)}`).digest('hex');
      const {error:insertError}=await db.from('agri_intelligence_items').insert({
        source_id:source.id,source_name:'NASA EONET',title:title.slice(0,300),summary:description||null,canonical_url:canonicalUrl,
        category:classify(title,description),geography_scope:'global',country_code:'UG',affected_crops:assets.crops,affected_livestock:assets.livestock,
        published_at:geometry[0]?.date||null,verification_status:'unverified',evidence_type:'dataset_observation',dedupe_key:dedupeKey,is_published:false,
        metadata:{ingestion_method:'nasa_eonet_api',eonet_event_id:String(event.id),categories:categoryNames,geometry,attribution:'NASA Earth Observatory Natural Event Tracker (EONET)',geographic_assignment:'Not assigned; reviewer must confirm relevance and coverage.'}
      });
      if(insertError?.code==='23505')duplicates++; else if(insertError)throw insertError; else inserted++;
    }
    await db.from('agri_sources').update({last_checked_at:new Date().toISOString(),last_success_at:new Date().toISOString(),last_error:null}).eq('id',source.id);
    return {checked:1,inserted,duplicates,failed:0};
  } catch(e) {
    const message=e instanceof Error?e.message.slice(0,500):'NASA EONET collection failed.';
    await db.from('agri_sources').update({last_checked_at:new Date().toISOString(),last_error:message}).eq('id',source.id);
    return {checked:1,inserted:0,duplicates:0,failed:1};
  } finally {clearTimeout(timeout);}
}

export async function ingestApprovedFeeds(db: SupabaseClient) {
  const { data: sources, error } = await db.from('agri_sources')
    .select('id,source_key,name,homepage_url,feed_url,country_code,access_status,enabled')
    .eq('enabled', true).eq('access_status', 'approved').not('feed_url', 'is', null).limit(20);
  if (error) throw error;

  let checked = 0, inserted = 0, duplicates = 0, failed = 0;
  for (const source of sources || []) {
    checked++;
    try {
      if (!allowedFeedUrl(source.feed_url, source.homepage_url)) throw new Error('Feed URL must use HTTPS and belong to the registered publisher domain.');
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 9000);
      let response: Response;
      try {
        response = await fetch(source.feed_url, {
          headers: { Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml', 'User-Agent': 'Omulimi-Agricultural-Intelligence/1.0 (+https://omulimiapp.vercel.app)' },
          signal: controller.signal,
        });
      } finally { clearTimeout(timeout); }
      if (!response.ok) throw new Error(`Feed returned HTTP ${response.status}.`);
      if (!allowedFeedUrl(response.url, source.homepage_url)) throw new Error('Feed redirected outside the registered publisher domain.');
      const xml = await response.text();
      if (xml.length > 1_500_000) throw new Error('Feed response exceeded the 1.5 MB safety limit.');
      const entries = feedEntries(xml);
      for (const entry of entries) {
        const canonicalUrl = normalizedUrl(entry.url);
        if (!canonicalUrl) continue;
        const assets = detectAssets(`${entry.title} ${entry.summary}`);
        const dedupeKey = createHash('sha256').update(canonicalUrl.toLowerCase()).digest('hex');
        const { error: insertError } = await db.from('agri_intelligence_items').insert({
          source_id: source.id,
          source_name: source.name,
          title: entry.title.slice(0, 300),
          summary: entry.summary || null,
          canonical_url: canonicalUrl,
          category: classify(entry.title, entry.summary),
          geography_scope: source.country_code === 'UG' ? 'national' : 'global',
          country_code: source.country_code || 'UG',
          affected_crops: assets.crops,
          affected_livestock: assets.livestock,
          published_at: entry.publishedAt,
          verification_status: 'unverified',
          evidence_type: 'source_report',
          dedupe_key: dedupeKey,
          is_published: false,
          metadata: { ingestion_method: 'rss', source_key: source.source_key },
        });
        if (insertError?.code === '23505') duplicates++;
        else if (insertError) throw insertError;
        else inserted++;
      }
      await db.from('agri_sources').update({ last_checked_at: new Date().toISOString(), last_success_at: new Date().toISOString(), last_error: null }).eq('id', source.id);
    } catch (sourceError) {
      failed++;
      const message = sourceError instanceof Error ? sourceError.message.slice(0, 500) : 'Unknown feed error';
      await db.from('agri_sources').update({ last_checked_at: new Date().toISOString(), last_error: message }).eq('id', source.id);
    }
  }
  const nasa = await ingestNasaEonet(db);
  return { checked: checked + nasa.checked, inserted: inserted + nasa.inserted, duplicates: duplicates + nasa.duplicates, failed: failed + nasa.failed };
}

function normalise(value: unknown) {
  return typeof value === 'string' ? value.trim().toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ') : '';
}

/**
 * Farmer-facing matching is deliberately stricter than external monitoring.
 * Global records are context only; non-Ugandan country records cannot create
 * Ugandan farm alerts. A reviewer must narrow an item to Uganda and its
 * verified administrative coverage before it can reach a farm.
 */
export function geographyMatches(farm: any, item: any) {
  if (String(item.country_code || '').toUpperCase() !== 'UG') return false;
  if (item.geography_scope === 'global') return false;
  if (item.geography_scope === 'national') return true;
  if (item.geography_scope === 'region') return Boolean(item.region) && normalise(farm.region) === normalise(item.region);
  if (item.geography_scope === 'district') return Boolean(item.district) && normalise(farm.district_name) === normalise(item.district);
  if (item.geography_scope === 'local') {
    if (!item.district || normalise(farm.district_name) !== normalise(item.district)) return false;
    const localArea = normalise(item.metadata?.local_area);
    if (!localArea) return false;
    return [farm.village, farm.parish, farm.subcounty].some(value => normalise(value) === localArea);
  }
  return false;
}

export function assetsMatch(farm: any, crops: any[], livestock: any[], item: any) {
  const farmCrops = crops.filter(row => row.farm_id === farm.id).map(row => normalise(row.crop_name));
  if (!farmCrops.length && farm.crop) farmCrops.push(normalise(farm.crop));
  const farmAnimals = livestock.filter(row => row.farm_id === farm.id).map(row => normalise(row.species));
  const wantedCrops = (item.affected_crops || []).map(normalise);
  const wantedAnimals = (item.affected_livestock || []).map(normalise);
  if (!wantedCrops.length && !wantedAnimals.length) return farmCrops.length > 0 || farmAnimals.length > 0;
  const cropMatch = farmCrops.some(name => wantedCrops.some(wanted => name === wanted || name.includes(wanted) || wanted.includes(name)));
  const animalMatch = farmAnimals.some(name => wantedAnimals.some(wanted => name === wanted || name.includes(wanted) || wanted.includes(name)));
  return cropMatch || animalMatch;
}

export function isInAppDeliveryEligible(profile: any) {
  return Boolean(profile?.proactive_contact_consent_at) && profile?.preferred_channel === 'in_app';
}

export async function dispatchWhatsAppOutboundMessages(db: SupabaseClient, limit = 20) {
  const templateName = process.env.WHATSAPP_TEMPLATE_FARM_ALERT || '';
  const templateLanguage = process.env.WHATSAPP_TEMPLATE_LANGUAGE || 'en_US';
  if (
    !templateName ||
    process.env.WHATSAPP_TEMPLATE_FARM_ALERT_APPROVED !== 'true' ||
    !process.env.WHATSAPP_PHONE_NUMBER_ID ||
    !process.env.WHATSAPP_ACCESS_TOKEN
  ) return { considered: 0, sent: 0, failed: 0, skipped: 'template_or_channel_not_configured' };

  const { data: pending, error: pendingError } = await db.from('whatsapp_outbound_messages')
    .select('id,request_key,user_id,recipient_wa_id,message_text,delivery_log_id,template_name,template_language,template_parameters,metadata')
    .eq('message_kind', 'farm_alert_template')
    .eq('status', 'pending')
    .order('created_at', { ascending: true })
    .limit(Math.max(1, Math.min(limit, 30)));
  if (pendingError) throw pendingError;
  if (!pending?.length) return { considered: 0, sent: 0, failed: 0, skipped: null };

  const results = await Promise.all((pending || []).map(async row => {
    const { data: claimed, error: claimError } = await db.from('whatsapp_outbound_messages')
      .update({ status: 'sending' })
      .eq('id', row.id)
      .eq('status', 'pending')
      .select('id')
      .maybeSingle();
    if (claimError) {
      console.error('Could not claim WhatsApp alert:', claimError.message);
      return 'failed' as const;
    }
    if (!claimed) return 'skipped' as const;

    try {
      const { data: connection, error: connectionError } = await db.from('farmer_whatsapp_connections')
        .select('wa_id,whatsapp_proactive_consent_at,whatsapp_opted_out_at')
        .eq('user_id', row.user_id)
        .maybeSingle();
      if (connectionError) throw connectionError;
      if (
        !connection?.wa_id ||
        !connection.whatsapp_proactive_consent_at ||
        connection.whatsapp_opted_out_at ||
        connection.wa_id !== row.recipient_wa_id
      ) {
        await db.from('whatsapp_outbound_messages').update({
          status: 'cancelled', last_error: 'WhatsApp consent was withdrawn before delivery.',
        }).eq('id', row.id);
        if (row.delivery_log_id) {
          await db.from('farmer_intelligence_delivery_log').update({
            status: 'cancelled', failure_reason: 'WhatsApp consent was withdrawn before delivery.',
          }).eq('id', row.delivery_log_id);
        }
        return 'skipped' as const;
      }

      const parameters = Array.isArray(row.template_parameters)
        ? row.template_parameters.filter((value: unknown): value is string => typeof value === 'string').slice(0, 10)
        : [];
      const providerMessageId = await sendWhatsAppTemplate(
        row.recipient_wa_id,
        row.template_name || templateName,
        row.template_language || templateLanguage,
        parameters,
      );
      const sentAt = new Date().toISOString();
      const { error: sentError } = await db.from('whatsapp_outbound_messages').update({
        provider_message_id: providerMessageId,
        status: 'sent',
        sent_at: sentAt,
        provider_status: 'sent',
        provider_status_at: sentAt,
        last_error: null,
      }).eq('id', row.id);
      if (sentError) {
        console.error('WhatsApp template accepted but outbound audit update failed:', sentError.message);
      }
      if (row.delivery_log_id) {
        const { error: logError } = await db.from('farmer_intelligence_delivery_log').update({
          status: 'sent',
          sent_at: sentAt,
          metadata: {
            ...(row.metadata || {}),
            delivery_surface: 'whatsapp_template',
            provider_message_id: providerMessageId,
            provider_status: 'sent',
            read_confirmation: false,
          },
        }).eq('id', row.delivery_log_id);
        if (logError) console.error('WhatsApp delivery ledger update failed:', logError.message);
      }
      const meta = row.metadata || {};
      if (row.user_id && meta.farm_id && meta.item_id) {
        const { error: eventError } = await db.from('farm_events').upsert([{
          user_id: row.user_id,
          farm_id: meta.farm_id,
          event_type: 'alert',
          source: 'system',
          source_record_type: 'agri_intelligence_items',
          source_record_id: meta.item_id,
          idempotency_key: `whatsapp-alert:${row.delivery_log_id || row.id}`,
          payload: {
            intelligence_item_id: meta.item_id,
            title: String(meta.title || '').slice(0, 300),
            category: String(meta.category || '').slice(0, 40),
            source_name: String(meta.source_name || '').slice(0, 120),
            published_at: meta.published_at || null,
            canonical_url: String(meta.canonical_url || '').slice(0, 1000),
            relevance_reason: String(meta.relevance_reason || '').slice(0, 500),
            delivery_channel: 'whatsapp',
            delivery_status: 'sent',
            delivery_log_id: row.delivery_log_id || null,
            provider_message_id: providerMessageId,
          },
        }], { onConflict: 'user_id,idempotency_key', ignoreDuplicates: true });
        if (eventError) console.error('Could not append WhatsApp alert to farm history:', eventError.message);
      }
      return 'sent' as const;
    } catch (error) {
      const reason = error instanceof Error ? error.message.slice(0, 500) : 'WhatsApp template delivery failed.';
      await db.from('whatsapp_outbound_messages').update({
        status: 'failed', last_error: reason,
      }).eq('id', row.id);
      if (row.delivery_log_id) {
        await db.from('farmer_intelligence_delivery_log').update({
          status: 'failed', failure_reason: reason,
        }).eq('id', row.delivery_log_id);
      }
      return 'failed' as const;
    }
  }));
  return {
    considered: pending.length,
    sent: results.filter(result => result === 'sent').length,
    failed: results.filter(result => result === 'failed').length,
    skipped: results.filter(result => result === 'skipped').length,
  };
}

export async function createWhatsAppFarmerNotifications(db: SupabaseClient, item: any) {
  if (
    item?.is_published !== true ||
    item?.verification_status !== 'verified' ||
    (item?.expires_at && new Date(item.expires_at).getTime() <= Date.now())
  ) return { queued: 0, sent: 0, failed: 0, skipped: 'item_not_eligible' };

  const templateName = process.env.WHATSAPP_TEMPLATE_FARM_ALERT || '';
  const templateLanguage = process.env.WHATSAPP_TEMPLATE_LANGUAGE || 'en_US';
  if (
    !templateName ||
    process.env.WHATSAPP_TEMPLATE_FARM_ALERT_APPROVED !== 'true' ||
    !process.env.WHATSAPP_PHONE_NUMBER_ID ||
    !process.env.WHATSAPP_ACCESS_TOKEN
  ) return { queued: 0, sent: 0, failed: 0, skipped: 'template_or_channel_not_configured' };

  const { data: farms, error: farmsError } = await db.from('farms')
    .select('id,user_id,label,crop,region,district_name,village,parish,subcounty,location_verification_status');
  if (farmsError) throw farmsError;
  const farmIds = (farms || []).map(farm => farm.id);
  if (!farmIds.length) return { queued: 0, sent: 0, failed: 0, skipped: 'no_farms' };

  const [cropResult, animalResult] = await Promise.all([
    db.from('farm_crops').select('farm_id,crop_name').eq('is_active', true).in('farm_id', farmIds),
    db.from('farm_livestock').select('farm_id,species').eq('is_active', true).in('farm_id', farmIds),
  ]);
  if (cropResult.error) throw cropResult.error;
  if (animalResult.error) throw animalResult.error;

  const matches = (farms || []).filter(farm =>
    farm.location_verification_status === 'verified' &&
    geographyMatches(farm, item) &&
    assetsMatch(farm, cropResult.data || [], animalResult.data || [], item)
  );
  if (!matches.length) return { queued: 0, sent: 0, failed: 0, skipped: 'no_relevant_farms' };

  const userIds = [...new Set(matches.map(farm => farm.user_id))];
  const { data: connections, error: connectionError } = await db.from('farmer_whatsapp_connections')
    .select('user_id,wa_id,whatsapp_proactive_consent_at,whatsapp_opted_out_at')
    .in('user_id', userIds);
  if (connectionError) throw connectionError;
  const eligibleConnections = new Map<string, any>((connections || [])
    .filter(connection => connection.wa_id && connection.whatsapp_proactive_consent_at && !connection.whatsapp_opted_out_at)
    .map(connection => [connection.user_id, connection]));
  if (!eligibleConnections.size) return { queued: 0, sent: 0, failed: 0, skipped: 'no_whatsapp_consent' };

  const recordsByUser = new Map<string, any>();
  for (const farm of matches) {
    if (!eligibleConnections.has(farm.user_id) || recordsByUser.has(farm.user_id)) continue;
    const cropNames = (cropResult.data || []).filter(row => row.farm_id === farm.id).map(row => row.crop_name);
    const animalNames = (animalResult.data || []).filter(row => row.farm_id === farm.id).map(row => row.species);
    const assets = [...cropNames, ...animalNames];
    const geographicLabel = item.geography_scope === 'national'
      ? 'Uganda-wide coverage'
      : [item.region, item.district, item.metadata?.local_area].filter(Boolean).join(', ');
    recordsByUser.set(farm.user_id, {
      user_id: farm.user_id,
      farm_id: farm.id,
      item_id: item.id,
      farm,
      relevance_reason: `Matched ${assets.length ? assets.join(', ') : (farm.crop || 'registered farm')} with ${geographicLabel || 'the verified farm location'}.`,
    });
  }

  let queued = 0;
  for (const record of recordsByUser.values()) {
    const urgentApproved = item.category === 'threat' && item.metadata?.urgent_approved === true;
    const { data: reservation, error: reservationError } = await db.rpc('reserve_farmer_whatsapp_delivery', {
      p_user_id: record.user_id,
      p_farm_id: record.farm_id,
      p_item_id: record.item_id,
      p_urgent_approved: urgentApproved,
    });
    if (reservationError) throw reservationError;
    const decision = Array.isArray(reservation) ? reservation[0] : reservation;
    if (!decision?.allowed || !decision?.delivery_id) continue;

    const connection = eligibleConnections.get(record.user_id);
    const title = String(item.title || 'Farm information').slice(0, 250);
    const summary = String(item.summary || item.title || 'Verified information may affect your farm.').slice(0, 900);
    const relevance = String(record.relevance_reason || '').slice(0, 500);
    const renderedText = `Omulimi farm alert: ${title}. ${summary} Why it matters: ${relevance}`.slice(0, 3800);
    const { error: queueError } = await db.from('whatsapp_outbound_messages').insert({
      request_key: `whatsapp-delivery:${decision.delivery_id}`,
      delivery_log_id: decision.delivery_id,
      user_id: record.user_id,
      recipient_wa_id: connection.wa_id,
      message_kind: 'farm_alert_template',
      message_text: renderedText,
      status: 'pending',
      template_name: templateName,
      template_language: templateLanguage,
      template_parameters: [title, summary, relevance],
      metadata: {
        item_id: item.id,
        farm_id: record.farm_id,
        title,
        category: item.category,
        source_name: item.source_name,
        published_at: item.published_at || null,
        canonical_url: item.canonical_url || null,
        relevance_reason: relevance,
      },
    });
    if (queueError) {
      await db.from('farmer_intelligence_delivery_log').update({
        status: 'failed', failure_reason: queueError.message.slice(0, 500),
      }).eq('id', decision.delivery_id);
      continue;
    }
    queued += 1;
  }

  const dispatch = queued ? await dispatchWhatsAppOutboundMessages(db, 20) : { sent: 0, failed: 0 };
  return { queued, sent: dispatch.sent || 0, failed: dispatch.failed || 0, skipped: null };
}

export async function createFarmerNotifications(db: SupabaseClient, item: any) {
  // Only current, verified, published intelligence is eligible for matching.
  if (
    item?.is_published !== true ||
    item?.verification_status !== 'verified' ||
    (item?.expires_at && new Date(item.expires_at).getTime() <= Date.now())
  ) return 0;

  const { data: farms, error: farmsError } = await db.from('farms')
    .select('id,user_id,label,crop,region,district_name,village,parish,subcounty,location_verification_status');
  if (farmsError) throw farmsError;
  const farmIds = (farms || []).map(farm => farm.id);
  if (!farmIds.length) return 0;

  const [cropResult, animalResult] = await Promise.all([
    db.from('farm_crops').select('farm_id,crop_name').eq('is_active', true).in('farm_id', farmIds),
    db.from('farm_livestock').select('farm_id,species').eq('is_active', true).in('farm_id', farmIds),
  ]);
  if (cropResult.error) throw cropResult.error;
  if (animalResult.error) throw animalResult.error;

  const matches = (farms || []).filter(farm =>
    farm.location_verification_status === 'verified' &&
    geographyMatches(farm, item) &&
    assetsMatch(farm, cropResult.data || [], animalResult.data || [], item)
  );
  if (!matches.length) return 0;

  const candidateUserIds = [...new Set(matches.map(farm => farm.user_id))];
  const { data: profiles, error: profileError } = await db.from('profiles')
    .select('id,proactive_contact_consent_at,preferred_channel')
    .in('id', candidateUserIds);
  if (profileError) throw profileError;
  const optedIn = new Set((profiles || [])
    .filter(isInAppDeliveryEligible)
    .map(profile => profile.id));
  if (!optedIn.size) return 0;

  // Keep one candidate per farmer. The database reservation function applies
  // the authoritative rolling seven-day limit under a per-farmer advisory lock.
  const recordsByUser = new Map<string, {
    user_id: string; farm_id: string; item_id: string; relevance_reason: string;
  }>();
  for (const farm of matches) {
    if (!optedIn.has(farm.user_id) || recordsByUser.has(farm.user_id)) continue;
    const farmCropNames = (cropResult.data || []).filter(row => row.farm_id === farm.id).map(row => row.crop_name);
    const farmAnimalNames = (animalResult.data || []).filter(row => row.farm_id === farm.id).map(row => row.species);
    const relevantAssets = [...farmCropNames, ...farmAnimalNames];
    const geographicLabel = item.geography_scope === 'national'
      ? 'Uganda-wide coverage'
      : [item.region, item.district, item.metadata?.local_area].filter(Boolean).join(', ');
    recordsByUser.set(farm.user_id, {
      user_id: farm.user_id,
      farm_id: farm.id,
      item_id: item.id,
      relevance_reason: `Matched ${relevantAssets.length ? relevantAssets.join(', ') : farm.crop} with ${geographicLabel || 'the verified farm location'}.`,
    });
  }

  let createdCount = 0;
  const createdEvents: Array<Record<string, unknown>> = [];
  for (const record of recordsByUser.values()) {
    const { data: reservation, error: reservationError } = await db.rpc('reserve_farmer_intelligence_delivery', {
      p_user_id: record.user_id,
      p_farm_id: record.farm_id,
      p_item_id: record.item_id,
      p_channel: 'in_app',
      p_urgent_approved: false,
    });
    if (reservationError) throw reservationError;
    const decision = Array.isArray(reservation) ? reservation[0] : reservation;
    if (!decision?.allowed || !decision?.delivery_id) continue;

    const { data: created, error: insertError } = await db.from('farmer_notifications')
      .upsert([record], { onConflict: 'user_id,farm_id,item_id', ignoreDuplicates: true })
      .select('id,user_id,farm_id');

    if (insertError) {
      await db.from('farmer_intelligence_delivery_log')
        .update({ status: 'failed', failure_reason: insertError.message.slice(0, 500) })
        .eq('id', decision.delivery_id);
      throw insertError;
    }

    if (!created?.length) {
      await db.from('farmer_intelligence_delivery_log')
        .update({ status: 'cancelled', failure_reason: 'Notification already existed; no new inbox item created.' })
        .eq('id', decision.delivery_id);
      continue;
    }

    const { error: sentError } = await db.from('farmer_intelligence_delivery_log')
      .update({
        status: 'sent',
        sent_at: new Date().toISOString(),
        metadata: { delivery_surface: 'in_app_inbox', read_confirmation: false },
      })
      .eq('id', decision.delivery_id);
    if (sentError) throw sentError;

    createdCount += created.length;
    for (const notification of created) {
      createdEvents.push({
        user_id: notification.user_id,
        farm_id: notification.farm_id,
        event_type: 'alert',
        source: 'system',
        source_record_type: 'farmer_notifications',
        source_record_id: notification.id,
        idempotency_key: `watchdog-alert:${item.id}:${notification.user_id}`,
        payload: {
          notification_id: notification.id,
          intelligence_item_id: item.id,
          title: String(item.title || '').slice(0, 300),
          category: String(item.category || '').slice(0, 40),
          source_name: String(item.source_name || '').slice(0, 120),
          published_at: item.published_at || null,
          canonical_url: String(item.canonical_url || '').slice(0, 1000),
          relevance_reason: record.relevance_reason,
          delivery_channel: 'in_app_inbox',
          delivery_status: 'created_not_confirmed_read',
        },
      });
    }
  }

  if (createdEvents.length) {
    const { error: eventError } = await db.from('farm_events').upsert(createdEvents, {
      onConflict: 'user_id,idempotency_key',
      ignoreDuplicates: true,
    });
    if (eventError) console.error('Could not append proactive alert to farm history:', eventError.message);
  }

  return createdCount;
}

/**
 * Vercel Cron sends its configured CRON_SECRET as a Bearer token.
 * The database stores only the SHA-256 digest; never compare or log plaintext.
 */
export async function requireWatchdogCron(req: VercelRequest, db: SupabaseClient) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) return false;
  const { data, error } = await db.from('watchdog_cron_auth')
    .select('token_hash').eq('id', true).maybeSingle();
  if (error || !data?.token_hash) return false;
  const supplied = createHash('sha256').update(token).digest('hex');
  return supplied.length === data.token_hash.length &&
    Buffer.from(supplied, 'hex').equals(Buffer.from(data.token_hash, 'hex'));
}

/**
 * Queue one evidence-based care-plan check-in per opted-in farmer per
 * rolling seven-day window. This writes to the append-only farm timeline;
 * it does not claim a push, SMS, or WhatsApp message was delivered.
 */
export async function runCarePlanFollowUps(db: SupabaseClient, now = new Date()) {
  const nowIso = now.toISOString();
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const { data: plans, error: plansError } = await db.from('crop_care_plans')
    .select('id,user_id,farm_id,crop_name,issue_name,started_at,next_review_at,status')
    .eq('status', 'active')
    .not('farm_id', 'is', null)
    .not('next_review_at', 'is', null)
    .lte('next_review_at', nowIso)
    .order('next_review_at', { ascending: true })
    .limit(500);
  if (plansError) throw plansError;
  if (!plans?.length) return { plansChecked: 0, eligibleFarmers: 0, queued: 0 };

  const userIds = [...new Set(plans.map(plan => plan.user_id).filter(Boolean))];
  const farmIds = [...new Set(plans.map(plan => plan.farm_id).filter(Boolean))];
  if (!userIds.length || !farmIds.length) return { plansChecked: plans.length, eligibleFarmers: 0, queued: 0 };

  const [profilesResult, farmsResult, notificationsResult, eventsResult] = await Promise.all([
    db.from('profiles').select('id,proactive_contact_consent_at,preferred_channel').in('id', userIds),
    db.from('farms').select('id,user_id').in('id', farmIds),
    db.from('farmer_notifications').select('user_id').in('user_id', userIds).gte('created_at', sevenDaysAgo),
    db.from('farm_events').select('user_id,event_type,source,occurred_at').in('user_id', userIds)
      .eq('event_type', 'follow_up').eq('source', 'system').gte('occurred_at', sevenDaysAgo).limit(1000),
  ]);
  if (profilesResult.error) throw profilesResult.error;
  if (farmsResult.error) throw farmsResult.error;
  if (notificationsResult.error) throw notificationsResult.error;
  if (eventsResult.error) throw eventsResult.error;

  const optedIn = new Set((profilesResult.data || [])
    .filter(profile => Boolean(profile.proactive_contact_consent_at) && profile.preferred_channel === 'in_app')
    .map(profile => profile.id));
  const contacted = new Set([
    ...(notificationsResult.data || []).map(row => row.user_id),
    ...(eventsResult.data || []).map(row => row.user_id),
  ]);
  const farmOwners = new Map((farmsResult.data || []).map(farm => [farm.id, farm.user_id]));
  const planByUser = new Map<string, any>();
  for (const plan of plans) {
    if (!optedIn.has(plan.user_id) || contacted.has(plan.user_id) || farmOwners.get(plan.farm_id) !== plan.user_id) continue;
    if (!planByUser.has(plan.user_id)) planByUser.set(plan.user_id, plan);
  }

  const dayKey = nowIso.slice(0, 10);
  const events = [...planByUser.values()].map(plan => ({
    user_id: plan.user_id,
    farm_id: plan.farm_id,
    event_type: 'follow_up',
    source: 'system',
    source_record_type: 'crop_care_plans',
    source_record_id: plan.id,
    idempotency_key: `proactive-care-review:${plan.user_id}:${dayKey}`,
    occurred_at: nowIso,
    payload: {
      trigger_type: 'care_plan_review',
      follow_up_status: 'pending',
      crop_name: String(plan.crop_name || '').slice(0, 80),
      issue_name: String(plan.issue_name || '').slice(0, 160),
      care_plan_started_at: plan.started_at,
      review_due_at: plan.next_review_at,
      reason: 'The saved crop-care plan reached its scheduled review date.',
      farmer_prompt: 'Ask what the farmer has observed since the last care-plan check. Do not assume the plan was followed or that the crop improved.',
    },
  }));
  if (!events.length) return { plansChecked: plans.length, eligibleFarmers: 0, queued: 0 };

  const { data: created, error: insertError } = await db.from('farm_events')
    .upsert(events, { onConflict: 'user_id,idempotency_key', ignoreDuplicates: true })
    .select('id,user_id');
  if (insertError) throw insertError;
  return { plansChecked: plans.length, eligibleFarmers: planByUser.size, queued: created?.length || 0 };
}


/**
 * Prepare a weekly farm briefing from the farmer's verified administrative
 * farm location, active crop records and a fresh Open-Meteo forecast.
 * It is stored in Farm Memory for Kato to present in the next relevant chat.
 * No push, SMS or WhatsApp delivery is claimed.
 */
export async function runWeeklyFarmBriefings(db: SupabaseClient, now = new Date()) {
  const nowIso = now.toISOString();
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const { data: profiles, error: profileError } = await db.from('profiles')
    .select('id,proactive_contact_consent_at,preferred_channel')
    .not('proactive_contact_consent_at', 'is', null)
    .eq('preferred_channel', 'in_app')
    .limit(500);
  if (profileError) throw profileError;
  const eligibleProfiles = profiles || [];
  if (!eligibleProfiles.length) return { eligibleFarmers: 0, farmsChecked: 0, briefingsQueued: 0, skipped: 0 };

  const userIds = eligibleProfiles.map(profile => profile.id);
  const [farmsResult, notificationsResult, recentEventsResult] = await Promise.all([
    db.from('farms')
      .select('id,user_id,label,crop,district_name,subcounty,latitude,longitude,location_source,location_verification_status,updated_at')
      .in('user_id', userIds)
      .eq('location_verification_status', 'verified')
      .order('updated_at', { ascending: false })
      .limit(500),
    db.from('farmer_notifications').select('user_id')
      .in('user_id', userIds).gte('created_at', sevenDaysAgo),
    db.from('farm_events').select('user_id,event_type,occurred_at')
      .in('user_id', userIds).eq('source', 'system')
      .in('event_type', ['follow_up', 'weather_action'])
      .gte('occurred_at', sevenDaysAgo).limit(2000),
  ]);
  if (farmsResult.error) throw farmsResult.error;
  if (notificationsResult.error) throw notificationsResult.error;
  if (recentEventsResult.error) throw recentEventsResult.error;

  const recentlyContacted = new Set([
    ...(notificationsResult.data || []).map(row => row.user_id),
    ...(recentEventsResult.data || []).map(row => row.user_id),
  ]);
  const optedIn = new Set(userIds);
  const farmByUser = new Map<string, any>();
  for (const farm of farmsResult.data || []) {
    if (!optedIn.has(farm.user_id) || recentlyContacted.has(farm.user_id) || farmByUser.has(farm.user_id)) continue;
    const latitude = Number(farm.latitude);
    const longitude = Number(farm.longitude);
    if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
        !Number.isFinite(longitude) || longitude < -180 || longitude > 180) continue;
    farmByUser.set(farm.user_id, farm);
  }
  const selectedFarms = [...farmByUser.values()].slice(0, 24);
  if (!selectedFarms.length) return {
    eligibleFarmers: eligibleProfiles.length, farmsChecked: (farmsResult.data || []).length,
    briefingsQueued: 0, skipped: eligibleProfiles.length,
  };

  const farmIds = selectedFarms.map(farm => farm.id);
  const { data: cropRows, error: cropError } = await db.from('farm_crops')
    .select('farm_id,crop_name,planting_date,growth_stage,area_share_percent')
    .in('farm_id', farmIds).eq('is_active', true).limit(600);
  if (cropError) throw cropError;
  const cropsByFarm = new Map<string, any[]>();
  for (const crop of cropRows || []) {
    const list = cropsByFarm.get(crop.farm_id) || [];
    if (list.length < 12) list.push(crop);
    cropsByFarm.set(crop.farm_id, list);
  }

  let queued = 0, skipped = 0, failedWeather = 0;
  // Small batches keep the scheduled function within its execution budget.
  for (let offset = 0; offset < selectedFarms.length; offset += 8) {
    const batch = selectedFarms.slice(offset, offset + 8);
    const outcomes = await Promise.all(batch.map(async farm => {
      const crops = cropsByFarm.get(farm.id) || [];
      if (!crops.length) return { status: 'skipped' as const };
      const params = new URLSearchParams({
        latitude: String(farm.latitude),
        longitude: String(farm.longitude),
        daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max',
        forecast_days: '7',
        timezone: 'Africa/Kampala',
      });
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      try {
        const response = await fetch(`https://api.open-meteo.com/v1/forecast?${params.toString()}`, {
          headers: { Accept: 'application/json' }, signal: controller.signal,
        });
        if (!response.ok) return { status: 'weather_failed' as const };
        const data = await response.json() as any;
        const daily = data?.daily;
        if (!Array.isArray(daily?.time) || daily.time.length < 3 ||
            !Array.isArray(daily.temperature_2m_max) || !Array.isArray(daily.temperature_2m_min) ||
            !Array.isArray(daily.precipitation_sum) || !Array.isArray(daily.precipitation_probability_max) ||
            !Array.isArray(daily.wind_speed_10m_max) || !Array.isArray(daily.weather_code)) {
          return { status: 'weather_failed' as const };
        }
        const forecast = daily.time.slice(0, 7).map((date: string, index: number) => ({
          date,
          max_temperature_c: Number.isFinite(daily.temperature_2m_max[index]) ? daily.temperature_2m_max[index] : null,
          min_temperature_c: Number.isFinite(daily.temperature_2m_min[index]) ? daily.temperature_2m_min[index] : null,
          rainfall_mm: Number.isFinite(daily.precipitation_sum[index]) ? daily.precipitation_sum[index] : null,
          rainfall_probability_percent: Number.isFinite(daily.precipitation_probability_max[index]) ? daily.precipitation_probability_max[index] : null,
          max_wind_speed_kmh: Number.isFinite(daily.wind_speed_10m_max[index]) ? daily.wind_speed_10m_max[index] : null,
          weather_code: Number.isFinite(daily.weather_code[index]) ? daily.weather_code[index] : null,
        }));
        const rainDays = forecast.filter((day: any) =>
          day.rainfall_probability_percent !== null && day.rainfall_probability_percent >= 60 &&
          day.rainfall_mm !== null && day.rainfall_mm > 0
        ).map((day: any) => day.date);
        const totalRain = forecast.reduce((sum: number, day: any) => sum + (day.rainfall_mm ?? 0), 0);
        const weekKey = forecast[0].date;
        const event = {
          user_id: farm.user_id,
          farm_id: farm.id,
          event_type: 'weather_action',
          source: 'system',
          source_record_type: 'weekly_weather_briefing',
          idempotency_key: `weekly-farm-briefing:${farm.user_id}:${weekKey}`,
          occurred_at: nowIso,
          payload: {
            trigger_type: 'weekly_farm_briefing',
            briefing_status: 'pending_kato_review',
            generated_at: nowIso,
            weather_source: 'Open-Meteo',
            weather_retrieved_at: nowIso,
            forecast_period: { start: forecast[0].date, end: forecast[forecast.length - 1].date, timezone: 'Africa/Kampala' },
            farm: {
              label: String(farm.label || 'Your farm').slice(0, 100),
              district: String(farm.district_name || '').slice(0, 100),
              subcounty: farm.subcounty ? String(farm.subcounty).slice(0, 100) : null,
              location_scope: farm.subcounty ? 'verified sub-county administrative reference' : 'verified district administrative reference',
              location_source: farm.location_source,
            },
            registered_crops: crops.map((crop: any) => ({
              crop: String(crop.crop_name || '').slice(0, 80),
              planting_date: crop.planting_date || null,
              farmer_confirmed_growth_stage: crop.growth_stage || null,
              area_share_percent: crop.area_share_percent === null ? null : Number(crop.area_share_percent),
            })),
            forecast,
            weather_summary: {
              forecast_rainfall_total_mm: Math.round(totalRain * 10) / 10,
              days_with_rain_probability_at_least_60_percent: rainDays,
              note: 'Forecast information, not a field measurement or guarantee.',
            },
            farmer_prompt: 'Give a short weekly briefing using the forecast and saved crop records. Connect weather to crop timing only where the crop stage and records support it. Give one practical observation or planning action. If stage or planting date is missing, say so and ask one focused question. Do not infer disease, soil moisture, irrigation need or treatment from forecast alone.',
            delivery_channel: 'Kato_in_app_next_chat',
            delivery_status: 'queued_in_farm_memory_not_yet_presented',
          },
        };
        const { data: inserted, error: insertError } = await db.from('farm_events')
          .upsert(event, { onConflict: 'user_id,idempotency_key', ignoreDuplicates: true })
          .select('id').maybeSingle();
        if (insertError) throw insertError;
        return { status: inserted ? 'queued' as const : 'duplicate' as const };
      } catch (error) {
        console.error('Weekly farm briefing weather fetch failed:', error instanceof Error ? error.message : 'Unknown error');
        return { status: 'weather_failed' as const };
      } finally {
        clearTimeout(timeout);
      }
    }));
    for (const outcome of outcomes) {
      if (outcome.status === 'queued') queued++;
      else if (outcome.status === 'weather_failed') failedWeather++;
      else skipped++;
    }
  }
  return {
    eligibleFarmers: eligibleProfiles.length,
    farmsChecked: selectedFarms.length,
    briefingsQueued: queued,
    skipped,
    weatherUnavailable: failedWeather,
    cappedForRuntime: selectedFarms.length === 24 && farmByUser.size > 24,
  };
}
