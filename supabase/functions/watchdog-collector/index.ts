import { createClient } from "npm:@supabase/supabase-js@2.117.3";
import {
  appEearsLogin,
  buildHlsAreaTask,
  downloadAppEearsRaster,
  summarizeHlsNdviGeoTiff,
  getAppEearsBundle,
  getAppEearsTaskStatus,
  resolveHlsNdviLayers,
  submitAppEearsTask,
} from "./appeears.ts";
import {
  classifyEonetGeography,
  createEonetObservationSnapshot,
  mergeEonetObservationMetadata,
  isAgricultureRelevantEonetCategory,
  normaliseDmsCapAlert,
  mergeDmsAlertMetadata,
  normaliseFewsMarketFact,
  mergeFewsMarketFactMetadata,
  type DmsCapAlert,
} from "./monitoring.ts";
import {
  aggregateSatelliteTileStatistics,
  estimateAdministrativePixelCount,
  extractSatelliteTileId,
  selectSatelliteSceneGroups,
  type SatelliteTileStatistic,
} from "./satellite.ts";

type XmlElement = {
  textContent: string | null;
  getAttribute(name: string): string | null;
  getElementsByTagNameNS(namespace: string, localName: string): XmlElement[];
  getElementsByTagName(name: string): XmlElement[];
};

declare const DOMParser: {
  new(): {
    parseFromString(source: string, mimeType: string): XmlElement;
  };
};

type EonetGeometry = {
  date?: string | null;
  type?: string | null;
  coordinates?: unknown;
};

type EonetEvent = {
  id?: string;
  title?: string;
  description?: string | null;
  link?: string;
  categories?: Array<{ title?: string; id?: string }>;
  geometry?: EonetGeometry[];
  sources?: Array<{ id?: string; url?: string }>;
};

const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
const secretKeysRaw = Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}";
const secretKeys = JSON.parse(secretKeysRaw) as Record<string, string>;
const adminKey = secretKeys.default || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

if (!supabaseUrl || !adminKey) {
  throw new Error("Supabase server configuration is incomplete.");
}

const db = createClient(supabaseUrl, adminKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

function json(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

async function sha256Hex(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function constantTimeEqual(left: string, right: string) {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let i = 0; i < left.length; i++) difference |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return difference === 0;
}

function classify(text: string): "threat" | "news" | "opportunity" | "market" | "research" | "environment" {
  const lower = text.toLowerCase();
  if (/grant|funding|call for applications|training|workshop|subsid|scholarship|buyer|market access|programme opportunity/.test(lower)) return "opportunity";
  if (/outbreak|epidemic|pest|locust|disease|flood|drought|wildfire|volcano|severe storm|cyclone|landslide|dust storm/.test(lower)) return "threat";
  if (/market price|commodity price|farm-gate price|trade price|price update/.test(lower)) return "market";
  if (/research|study finds|new variety|new breed|trial results|scientists|discovery/.test(lower)) return "research";
  if (/climate|weather|rainfall|temperature|vegetation|environment/.test(lower)) return "environment";
  return "news";
}

function detectCrops(text: string) {
  const lower = text.toLowerCase();
  const terms: Record<string, string[]> = {
    maize: ["maize", "corn"], beans: ["beans", "bean"], coffee: ["coffee"],
    banana: ["banana", "matooke"], tomato: ["tomato"], potato: ["potato"],
    cassava: ["cassava"], rice: ["rice"],
  };
  return Object.entries(terms)
    .filter(([, values]) => values.some((term) => lower.includes(term)))
    .map(([crop]) => crop);
}



function detectLivestock(text: string) {
  const lower = text.toLowerCase();
  const terms: Record<string, string[]> = {
    cattle: ["cattle", "cow", "cows", "beef", "dairy"],
    goats: ["goat", "goats"], sheep: ["sheep"],
    poultry: ["poultry", "chicken", "chickens", "broiler", "layer"],
    pigs: ["pig", "pigs", "swine"], fish: ["fish", "aquaculture"],
    rabbits: ["rabbit", "rabbits"],
  };
  return Object.entries(terms)
    .filter(([, values]) => values.some((term) => lower.includes(term)))
    .map(([animal]) => animal);
}

function normalizedHttpsUrl(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return null;
    url.hash = "";
    url.searchParams.sort();
    return url.toString();
  } catch {
    return null;
  }
}

function allowedFeedUrl(feedUrl: string, homepageUrl: string) {
  try {
    const feed = new URL(feedUrl);
    const homepage = new URL(homepageUrl);
    return feed.protocol === "https:" &&
      (feed.hostname === homepage.hostname || feed.hostname.endsWith(`.${homepage.hostname}`));
  } catch {
    return false;
  }
}

function nodeText(parent: XmlElement, names: string[]) {
  for (const name of names) {
    const node = parent.getElementsByTagNameNS("*", name)[0] || parent.getElementsByTagName(name)[0];
    if (node?.textContent) return node.textContent.trim();
  }
  return "";
}

function parseFeedEntries(xml: string) {
  const document = new DOMParser().parseFromString(xml, "application/xml");
  if (!document || document.getElementsByTagName("parsererror").length) {
    throw new Error("Publisher feed is not valid XML.");
  }
  const rssItems = Array.from(document.getElementsByTagName("item"));
  const atomEntries = Array.from(document.getElementsByTagNameNS("*", "entry"));
  return [...rssItems, ...atomEntries].slice(0, 40).map((entry) => {
    const title = nodeText(entry, ["title"]);
    const summary = nodeText(entry, ["description", "summary", "encoded", "content"])
      .replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 500);
    const linkNode = entry.getElementsByTagNameNS("*", "link")[0] || entry.getElementsByTagName("link")[0];
    const rawLink = linkNode?.getAttribute("href") || linkNode?.textContent?.trim() || "";
    const dateText = nodeText(entry, ["pubDate", "published", "updated", "date"]);
    const parsed = dateText ? new Date(dateText) : null;
    return {
      title,
      summary,
      url: rawLink,
      publishedAt: parsed && !Number.isNaN(parsed.getTime()) ? parsed.toISOString() : null,
    };
  }).filter((item) => item.title.length >= 5 && item.url);
}

async function collectApprovedRss() {
  const { data: sources, error } = await db.from("agri_sources")
    .select("id,source_key,name,homepage_url,feed_url,country_code")
    .eq("enabled", true)
    .eq("access_status", "approved")
    .in("access_method", ["rss", "licensed_feed"])
    .not("feed_url", "is", null)
    .limit(12);
  if (error) throw error;

  let checked = 0;
  let inserted = 0;
  let duplicates = 0;
  let failed = 0;

  for (let offset = 0; offset < (sources || []).length; offset += 3) {
    const batch = (sources || []).slice(offset, offset + 3);
    const results = await Promise.all(batch.map(async (source) => {
      try {
        if (!source.feed_url || !allowedFeedUrl(source.feed_url, source.homepage_url)) {
          throw new Error("Feed URL must use HTTPS and belong to the registered publisher domain.");
        }
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 8000);
        let response: Response;
        try {
          response = await fetch(source.feed_url, {
            headers: { Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml" },
            signal: controller.signal,
          });
        } finally {
          clearTimeout(timeout);
        }
        if (!response.ok) throw new Error(`Feed returned HTTP ${response.status}.`);
        if (!allowedFeedUrl(response.url, source.homepage_url)) {
          throw new Error("Feed redirected outside the registered publisher domain.");
        }
        const xml = await response.text();
        if (xml.length > 1_500_000) throw new Error("Feed response exceeded the 1.5 MB safety limit.");
        const entries = parseFeedEntries(xml);
        let sourceInserted = 0;
        let sourceDuplicates = 0;
        for (const entry of entries) {
          const canonicalUrl = normalizedHttpsUrl(entry.url);
          if (!canonicalUrl) continue;
          const combined = `${entry.title} ${entry.summary}`;
          const dedupeKey = await sha256Hex(canonicalUrl.toLowerCase());
          const { error: insertError } = await db.from("agri_intelligence_items").insert({
            source_id: source.id,
            source_name: source.name,
            title: entry.title.slice(0, 300),
            summary: entry.summary || null,
            canonical_url: canonicalUrl,
            category: classify(combined),
            geography_scope: source.country_code === "UG" ? "national" : "global",
            country_code: source.country_code || "UG",
            affected_crops: detectCrops(combined),
            affected_livestock: detectLivestock(combined),
            published_at: entry.publishedAt,
            verification_status: "unverified",
            evidence_type: "source_report",
            dedupe_key: dedupeKey,
            is_published: false,
            metadata: { ingestion_method: "rss", source_key: source.source_key },
          });
          if (insertError?.code === "23505") sourceDuplicates++;
          else if (insertError) throw insertError;
          else sourceInserted++;
        }
        await db.from("agri_sources").update({
          last_checked_at: new Date().toISOString(),
          last_success_at: new Date().toISOString(),
          last_error: null,
        }).eq("id", source.id);
        return { checked: 1, inserted: sourceInserted, duplicates: sourceDuplicates, failed: 0 };
      } catch (error) {
        const message = error instanceof Error ? error.message.slice(0, 500) : "RSS collection failed.";
        await db.from("agri_sources").update({
          last_checked_at: new Date().toISOString(),
          last_error: message,
        }).eq("id", source.id);
        return { checked: 1, inserted: 0, duplicates: 0, failed: 1 };
      }
    }));
    for (const result of results) {
      checked += result.checked;
      inserted += result.inserted;
      duplicates += result.duplicates;
      failed += result.failed;
    }
  }

  return { checked, inserted, duplicates, failed };
}

async function collectEonet() {
  const { data: source, error: sourceError } = await db
    .from("agri_sources")
    .select("id,api_base_url,access_status,enabled")
    .eq("source_key", "nasa_eonet")
    .maybeSingle();

  if (sourceError) throw sourceError;
  if (!source || !source.enabled || source.access_status !== "approved" || !source.api_base_url) {
    return {
      checked: 0,
      inserted: 0,
      duplicates: 0,
      changed: 0,
      skippedWithoutGeography: 0,
      skippedNotAgricultureRelevant: 0,
      scopeCounts: { national: 0, region: 0, global: 0 },
      skipped: true,
    };
  }

  const base = new URL(source.api_base_url);
  if (
    base.protocol !== "https:" ||
    base.hostname !== "eonet.gsfc.nasa.gov" ||
    base.pathname.replace(/\/$/, "") !== "/api/v3"
  ) {
    throw new Error("NASA EONET API base URL is not an approved official endpoint.");
  }

  const endpoint = new URL("/api/v3/events", base.origin);
  endpoint.searchParams.set("status", "open");
  endpoint.searchParams.set("days", "30");
  endpoint.searchParams.set("limit", "100");

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(endpoint, {
      headers: {
        Accept: "application/json",
        "User-Agent": "Omulimi-Agricultural-Intelligence/1.0 (+https://omulimiapp.vercel.app)",
      },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`NASA EONET returned HTTP ${response.status}.`);

    const payload = await response.json() as { events?: EonetEvent[] };
    const events = Array.isArray(payload.events) ? payload.events : [];
    let inserted = 0;
    let duplicates = 0;
    let skippedWithoutGeography = 0;
    let skippedNotAgricultureRelevant = 0;
    let nationalEvents = 0;
    let regionalEvents = 0;
    let globalEvents = 0;
    let changedEvents = 0;

    for (const event of events) {
      const id = typeof event.id === "string" ? event.id.trim() : "";
      const title = typeof event.title === "string" ? event.title.trim() : "";
      if (!id || title.length < 5) continue;

      const description = typeof event.description === "string" ? event.description.slice(0, 500) : "";
      const canonicalUrl = typeof event.link === "string" && event.link.startsWith("https://")
        ? event.link
        : `https://eonet.gsfc.nasa.gov/api/v3/events/${encodeURIComponent(id)}`;
      const categories = Array.isArray(event.categories)
        ? event.categories.map((category) => String(category.title || category.id || "")).filter(Boolean)
        : [];
      const fullGeometry = Array.isArray(event.geometry) ? event.geometry : [];
      if (!isAgricultureRelevantEonetCategory(categories)) {
        skippedNotAgricultureRelevant++;
        continue;
      }
      const geographicAssignment = classifyEonetGeography(fullGeometry);
      if (!geographicAssignment) {
        skippedWithoutGeography++;
        continue;
      }
      if (geographicAssignment.scope === "national") nationalEvents++;
      else if (geographicAssignment.scope === "region") regionalEvents++;
      else globalEvents++;

      const observation = createEonetObservationSnapshot(fullGeometry, categories);
      const geometry = observation.geometry;
      const observedAt = new Date().toISOString();
      const initialObservation = mergeEonetObservationMetadata(null, observation, observedAt);
      const sources = Array.isArray(event.sources)
        ? event.sources.slice(0, 5).map((item) => ({ id: item.id || null, url: item.url || null }))
        : [];
      const dedupeKey = await sha256Hex(`nasa-eonet:${id}`);
      const combinedText = `${title} ${description} ${categories.join(" ")}`;

      const { error: insertError } = await db.from("agri_intelligence_items").insert({
        source_id: source.id,
        source_name: "NASA EONET",
        title: title.slice(0, 300),
        summary: description || null,
        canonical_url: canonicalUrl,
        category: classify(combinedText),
        geography_scope: geographicAssignment.scope,
        country_code: "UG",
        affected_crops: detectCrops(combinedText),
        affected_livestock: [],
        published_at: observation.observed_at || null,
        expires_at: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString(),
        verification_status: "unverified",
        evidence_type: "dataset_observation",
        dedupe_key: dedupeKey,
        is_published: false,
        metadata: {
          ...initialObservation.metadata,
          ingestion_method: "nasa_eonet_api",
          eonet_event_id: id,
          sources,
          attribution: "NASA Earth Observatory Natural Event Tracker (EONET)",
          monitoring_audience: "Uganda",
          geographic_assignment: geographicAssignment.rationale,
          geographic_assignment_scope: geographicAssignment.scope,
          exact_administrative_location_verified: false,
          agricultural_impact_verified: false,
          requires_human_review_before_publication: true,
        },
      });

      if (insertError?.code === "23505") {
        duplicates++;
        const { data: existing, error: existingError } = await db.from("agri_intelligence_items")
          .select("id,metadata,is_published,verification_status")
          .eq("dedupe_key", dedupeKey)
          .maybeSingle();
        if (existingError) throw existingError;
        if (existing) {
          const refreshed = mergeEonetObservationMetadata(
            existing.metadata as Record<string, unknown> | null,
            observation,
            new Date().toISOString(),
          );
          if (refreshed.changed) changedEvents++;
          const refresh: Record<string, unknown> = {
            metadata: { ...refreshed.metadata, sources },
          };
          if (!existing.is_published && existing.verification_status !== "disputed") {
            refresh.expires_at = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();
            if (existing.verification_status === "expired") refresh.verification_status = "unverified";
          }
          const { error: refreshError } = await db.from("agri_intelligence_items").update(refresh).eq("id", existing.id);
          if (refreshError) throw refreshError;
        }
      } else if (insertError) throw insertError;
      else inserted++;
    }

    await db.from("agri_sources").update({
      last_checked_at: new Date().toISOString(),
      last_success_at: new Date().toISOString(),
      last_error: null,
    }).eq("id", source.id);

    return {
      checked: 1,
      inserted,
      duplicates,
      changed: changedEvents,
      skippedWithoutGeography,
      skippedNotAgricultureRelevant,
      scopeCounts: { national: nationalEvents, region: regionalEvents, global: globalEvents },
      skipped: false,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 500) : "NASA EONET collection failed.";
    await db.from("agri_sources").update({
      last_checked_at: new Date().toISOString(),
      last_error: message,
    }).eq("id", source.id);
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}



async function collectUgandaDmsCapAlerts() {
  const { data: source, error: sourceError } = await db
    .from("agri_sources")
    .select("id,api_base_url,access_status,enabled")
    .eq("source_key", "uganda_dms_cap")
    .maybeSingle();

  if (sourceError) throw sourceError;
  if (!source || !source.enabled || source.access_status !== "approved" || !source.api_base_url) {
    return { checked: 0, inserted: 0, duplicates: 0, changed: 0, skippedExpired: 0, skipped: true };
  }

  const endpoint = new URL(source.api_base_url);
  if (
    endpoint.protocol !== "https:" ||
    endpoint.hostname !== "wids.mwe.go.ug" ||
    endpoint.pathname !== "/api/v1/cap/all"
  ) {
    throw new Error("Uganda DMS CAP endpoint is not the approved official alert endpoint.");
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(endpoint, {
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`Uganda DMS CAP returned HTTP ${response.status}.`);
    const payload = await response.json() as { status?: string; alerts?: DmsCapAlert[] };
    if (payload.status !== "ok" || !Array.isArray(payload.alerts)) {
      throw new Error("Uganda DMS CAP response did not contain the documented active-alert list.");
    }

    let inserted = 0;
    let duplicates = 0;
    let changed = 0;
    let skippedExpired = 0;
    const now = new Date();
    for (const rawAlert of payload.alerts.slice(0, 100)) {
      const alert = normaliseDmsCapAlert(rawAlert);
      if (!alert || !alert.validTo || !alert.capXmlUrl && !alert.htmlUrl) continue;
      if (Date.parse(alert.validTo) <= now.getTime()) {
        skippedExpired++;
        continue;
      }

      const areaText = alert.areaNames.length ? alert.areaNames.join(", ") : "See official alert coverage";
      const summary = `Official Uganda DMS ${alert.severityLabel || "weather"} alert. Affected area(s): ${areaText}. Valid until ${alert.validTo}. Consult the linked official CAP record for full hazard details and instructions.`;
      const canonicalUrl = alert.htmlUrl || alert.capXmlUrl;
      if (!canonicalUrl) continue;
      const dedupeKey = await sha256Hex(`uganda-dms-cap:${alert.id}`);
      const nowIso = new Date().toISOString();
      const metadata = mergeDmsAlertMetadata(null, alert, nowIso).metadata;
      const combinedText = `${alert.title} ${summary}`;

      const { error: insertError } = await db.from("agri_intelligence_items").insert({
        source_id: source.id,
        source_name: "Uganda Department of Meteorological Services",
        title: alert.title,
        summary: summary.slice(0, 1200),
        canonical_url: canonicalUrl,
        category: "threat",
        geography_scope: "national",
        country_code: "UG",
        affected_crops: detectCrops(combinedText),
        affected_livestock: [],
        published_at: alert.validFrom,
        expires_at: alert.validTo,
        verification_status: "unverified",
        evidence_type: "official_notice",
        dedupe_key: dedupeKey,
        is_published: false,
        metadata: {
          ...metadata,
          ingestion_method: "uganda_dms_cap_api",
          cap_alert_id: alert.id,
          severity: alert.severity,
          severity_label: alert.severityLabel,
          area_names: alert.areaNames,
          cap_xml_url: alert.capXmlUrl,
          html_url: alert.htmlUrl,
          attribution: "Uganda Department of Meteorological Services",
          monitoring_audience: "Uganda",
          coverage_review_required: true,
          geographic_assignment: "Official Uganda CAP alert. The publisher's area names are retained as evidence; an administrator must map them to Omulimi's farm geography before publication.",
          requires_human_review_before_publication: true,
        },
      });

      if (insertError?.code === "23505") {
        duplicates++;
        const { data: existing, error: existingError } = await db.from("agri_intelligence_items")
          .select("id,metadata,is_published,verification_status")
          .eq("dedupe_key", dedupeKey)
          .maybeSingle();
        if (existingError) throw existingError;
        if (existing) {
          const refreshed = mergeDmsAlertMetadata(
            existing.metadata as Record<string, unknown> | null,
            alert,
            nowIso,
          );
          if (refreshed.changed) changed++;
          const update: Record<string, unknown> = {
            metadata: {
              ...refreshed.metadata,
              ingestion_method: "uganda_dms_cap_api",
              cap_alert_id: alert.id,
              cap_xml_url: alert.capXmlUrl,
              html_url: alert.htmlUrl,
              coverage_review_required: true,
            },
            expires_at: alert.validTo,
          };
          if (!existing.is_published && existing.verification_status !== "disputed") {
            update.title = alert.title;
            update.summary = summary.slice(0, 1200);
            update.published_at = alert.validFrom;
            if (existing.verification_status === "expired") update.verification_status = "unverified";
          }
          const { error: refreshError } = await db.from("agri_intelligence_items")
            .update(update).eq("id", existing.id);
          if (refreshError) throw refreshError;
        }
      } else if (insertError) {
        throw insertError;
      } else {
        inserted++;
      }
    }

    await db.from("agri_sources").update({
      last_checked_at: new Date().toISOString(),
      last_success_at: new Date().toISOString(),
      last_error: null,
    }).eq("id", source.id);

    return { checked: 1, inserted, duplicates, changed, skippedExpired, skipped: false };
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 500) : "Uganda DMS CAP collection failed.";
    await db.from("agri_sources").update({
      last_checked_at: new Date().toISOString(),
      last_error: message,
    }).eq("id", source.id);
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}



async function collectFewsNetMarketPrices() {
  const { data: source, error: sourceError } = await db
    .from("agri_sources")
    .select("id,api_base_url,access_status,enabled,last_success_at")
    .eq("source_key", "fews_net")
    .maybeSingle();
  if (sourceError) throw sourceError;
  if (!source || !source.enabled || source.access_status !== "approved" || !source.api_base_url) {
    return { checked: 0, inserted: 0, duplicates: 0, changed: 0, failed: 0, skippedStale: 0, skipped: true };
  }

  const base = new URL(source.api_base_url);
  if (base.protocol !== "https:" || base.hostname !== "fdw.fews.net" ||
      (base.pathname !== "/api/marketpricefacts" && base.pathname !== "/api/marketpricefacts/")) {
    throw new Error("FEWS NET market-price endpoint is not the approved documented API route.");
  }
  if (source.last_success_at && Date.now() - Date.parse(source.last_success_at) < 20 * 60 * 60 * 1000) {
    return { checked: 0, inserted: 0, duplicates: 0, changed: 0, failed: 0, skippedStale: 0, skipped: true, reason: "daily_poll_interval" };
  }

  const countries = ["UG", "KE", "TZ", "RW", "BI", "SS", "CD"];
  const startDate = new Date(Date.now() - 180 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  let inserted = 0, duplicates = 0, changed = 0, failed = 0, skippedStale = 0, checked = 0;
  const errors: string[] = [];

  for (let offset = 0; offset < countries.length; offset += 2) {
    const batch = countries.slice(offset, offset + 2);
    const results = await Promise.all(batch.map(async (countryCode) => {
      try {
        const endpoint = new URL(base.toString());
        endpoint.searchParams.set("format", "json");
        endpoint.searchParams.set("country_code", countryCode);
        endpoint.searchParams.set("start_date", startDate);
        endpoint.searchParams.set("page_size", "100");
        endpoint.searchParams.set("offset", "0");
        endpoint.searchParams.set("fields", "simple");
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 12000);
        let response: Response;
        try {
          response = await fetch(endpoint, { headers: { Accept: "application/json" }, signal: controller.signal });
        } finally {
          clearTimeout(timeout);
        }
        if (!response.ok) throw new Error("FEWS NET market API returned HTTP " + response.status + " for " + countryCode + ".");
        const finalUrl = new URL(response.url);
        if (finalUrl.protocol !== "https:" || finalUrl.hostname !== "fdw.fews.net" || !finalUrl.pathname.startsWith("/api/marketpricefacts")) {
          throw new Error("FEWS NET market API redirected outside its documented endpoint.");
        }
        const responseText = await response.text();
        if (responseText.length > 2000000) throw new Error("FEWS NET market API response exceeded the 2 MB safety limit.");
        const payload = JSON.parse(responseText) as { results?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>;
        const rows = Array.isArray(payload) ? payload : Array.isArray(payload.results) ? payload.results : null;
        if (!rows) throw new Error("FEWS NET market API response did not contain a results array.");

        let countryInserted = 0, countryDuplicates = 0, countryChanged = 0, countrySkippedStale = 0;
        for (const row of rows.slice(0, 100)) {
          const fact = normaliseFewsMarketFact(row, countryCode);
          if (!fact) continue;
          const periodTime = Date.parse(fact.periodDate);
          const expiresAt = new Date(periodTime + 180 * 24 * 60 * 60 * 1000).toISOString();
          if (Date.parse(expiresAt) <= Date.now()) { countrySkippedStale++; continue; }
          const seriesIdentity = fact.seriesId || (fact.product.toLowerCase() + ":" + fact.market.toLowerCase());
          // Preserve the original key so existing production observations are updated, not duplicated.
          const dedupeKey = await sha256Hex("fewsnet-market:" + fact.countryCode + ":" + seriesIdentity + ":" + fact.periodDate.slice(0, 10));
          const currencyText = fact.currency || "not supplied by the returned record";
          const unitText = fact.unit || "not supplied by the returned record";
          const title = (fact.product + " price — " + fact.market + " — " + fact.periodDate.slice(0, 10)).slice(0, 300);
          const summary = "FEWS NET market-price data reports a numeric value of " + fact.value.toLocaleString("en-US") +
            " for " + fact.product + " at " + fact.market + ", " + fact.countryCode +
            ", for the period beginning " + fact.periodDate.slice(0, 10) +
            (fact.priceType ? " (" + fact.priceType.toLowerCase() + ")" : "") +
            ". Currency: " + currencyText + ". Measurement unit: " + unitText +
            ". This is a dated observation, not a live quote or price forecast. Do not present it as a currency quote when the source record does not provide a currency.";
          const nowIso = new Date().toISOString();
          const metadata = mergeFewsMarketFactMetadata(null, fact, nowIso, endpoint.toString()).metadata;

          const { error: insertError } = await db.from("agri_intelligence_items").insert({
            source_id: source.id,
            source_name: "FEWS NET Data Warehouse",
            title,
            summary: summary.slice(0, 1200),
            canonical_url: endpoint.toString(),
            category: "market",
            geography_scope: fact.countryCode === "UG" ? "national" : "region",
            country_code: fact.countryCode,
            region: fact.countryCode === "UG" ? null : "East Africa",
            affected_crops: detectCrops(fact.product),
            affected_livestock: [],
            published_at: fact.periodDate,
            expires_at: expiresAt,
            verification_status: "unverified",
            evidence_type: "dataset_observation",
            dedupe_key: dedupeKey,
            is_published: false,
            metadata,
          });
          if (insertError?.code === "23505") {
            countryDuplicates++;
            const { data: existing, error: existingError } = await db.from("agri_intelligence_items")
              .select("id,metadata,is_published,verification_status").eq("dedupe_key", dedupeKey).maybeSingle();
            if (existingError) throw existingError;
            if (existing) {
              const previousMetadata = (existing.metadata as Record<string, unknown> | null) || {};
              const variantConflict =
                String(previousMetadata.product || "").toLowerCase() !== fact.product.toLowerCase() ||
                String(previousMetadata.market || "").toLowerCase() !== fact.market.toLowerCase() ||
                String(previousMetadata.price_type || "").toLowerCase() !== (fact.priceType || "").toLowerCase() ||
                String(previousMetadata.reported_currency || "").toUpperCase() !== (fact.currency || "").toUpperCase() ||
                String(previousMetadata.reported_unit || "").toLowerCase() !== (fact.unit || "").toLowerCase();
              const merged = mergeFewsMarketFactMetadata(previousMetadata, fact, nowIso, endpoint.toString());
              if (merged.changed) countryChanged++;
              const update: Record<string, unknown> = { expires_at: expiresAt };
              if (variantConflict) {
                update.metadata = {
                  ...previousMetadata,
                  source_variant_conflict: {
                    detected_at: nowIso,
                    incoming_product: fact.product,
                    incoming_market: fact.market,
                    incoming_price_type: fact.priceType,
                    incoming_currency: fact.currency,
                    incoming_unit: fact.unit,
                    incoming_value: fact.value,
                  },
                  price_unit_currency_context_review_required: true,
                  requires_human_review_before_publication: true,
                };
              } else if (!existing.is_published && existing.verification_status !== "disputed") {
                update.metadata = merged.metadata;
                update.title = title;
                update.summary = summary.slice(0, 1200);
                if (existing.verification_status === "expired") update.verification_status = "unverified";
              } else if (existing.is_published && merged.changed) {
                update.metadata = {
                  ...merged.metadata,
                  reported_value: previousMetadata.reported_value,
                  reported_currency: previousMetadata.reported_currency ?? null,
                  reported_unit: previousMetadata.reported_unit ?? null,
                  pending_revision: {
                    value: fact.value,
                    currency: fact.currency,
                    unit: fact.unit,
                    detected_at: nowIso,
                  },
                  published_observation_preserved: true,
                };
              } else {
                update.metadata = merged.metadata;
              }
              const { error: updateError } = await db.from("agri_intelligence_items").update(update).eq("id", existing.id);
              if (updateError) throw updateError;
            }
          } else if (insertError) throw insertError;
          else countryInserted++;
        }
        return { checked: 1, inserted: countryInserted, duplicates: countryDuplicates, changed: countryChanged, failed: 0, skippedStale: countrySkippedStale };
      } catch (error) {
        return { checked: 1, inserted: 0, duplicates: 0, changed: 0, failed: 1, skippedStale: 0, message: error instanceof Error ? error.message.slice(0, 400) : "FEWS NET collection failed." };
      }
    }));
    for (const result of results) {
      checked += result.checked; inserted += result.inserted; duplicates += result.duplicates;
      changed += result.changed; failed += result.failed; skippedStale += result.skippedStale;
      if ("message" in result && result.message) errors.push(result.message);
    }
  }
  await db.from("agri_sources").update({
    last_checked_at: new Date().toISOString(),
    ...(failed === 0 ? { last_success_at: new Date().toISOString(), last_error: null } : { last_error: errors.join(" | ").slice(0, 500) }),
  }).eq("id", source.id);
  return { checked, inserted, duplicates, changed, failed, skippedStale, skipped: false };
}


type AdminBoundaryFeature = {
  type?: string;
  properties?: { id?: string; name?: string; area_km2?: number };
  geometry?: { type?: string; coordinates?: unknown };
};

function validateAdminGeometry(feature: AdminBoundaryFeature, expectedId: string) {
  if (feature.properties?.id !== expectedId || !feature.geometry) return false;
  const geometry = feature.geometry;
  if (geometry.type !== "Polygon" && geometry.type !== "MultiPolygon") return false;
  let positions = 0;
  let valid = true;
  const walk = (value: unknown) => {
    if (!valid) return;
    if (Array.isArray(value)) {
      if (value.length >= 2 && typeof value[0] === "number" && typeof value[1] === "number") {
        positions++;
        const [longitude, latitude] = value as number[];
        if (!Number.isFinite(longitude) || !Number.isFinite(latitude) ||
            longitude < 27 || longitude > 36 || latitude < -2 || latitude > 6) valid = false;
      } else for (const child of value) walk(child);
    } else valid = false;
  };
  walk(geometry.coordinates);
  return valid && positions >= 4 && positions <= 25_000;
}

async function loadAdminBoundaryFeatures(scope: "district" | "subcounty") {
  const url = new URL("https://data.mnwll.tech/api/geo/" + (scope === "district" ? "districts" : "subcounties"));
  const response = await fetch(url, { headers: { Accept: "application/geo+json, application/json" }, signal: AbortSignal.timeout(15_000) });
  if (!response.ok || new URL(response.url).hostname !== "data.mnwll.tech") {
    throw new Error("Uganda administrative boundary source returned an invalid response.");
  }
  const raw = await response.text();
  if (raw.length > 6_000_000) throw new Error("Administrative boundary response exceeded the 6 MB safety limit.");
  const payload = JSON.parse(raw) as { type?: string; features?: AdminBoundaryFeature[] };
  if (payload.type !== "FeatureCollection" || !Array.isArray(payload.features)) {
    throw new Error("Administrative boundary source did not return a GeoJSON FeatureCollection.");
  }
  return new Map(payload.features.map(feature => [String(feature.properties?.id || ""), feature]));
}

async function collectSatelliteCropObservations() {
  const { data: farms, error: farmsError } = await db.from("farms")
    .select("district_unit_id,district_name,subcounty_unit_id,subcounty,location_verification_status")
    .eq("location_verification_status", "verified")
    .limit(2000);
  if (farmsError) throw farmsError;

  const units = new Map<string, { admin_unit_id: string; admin_unit_name: string; spatial_scope: "district" | "subcounty" }>();
  for (const farm of farms || []) {
    const id = typeof farm.subcounty_unit_id === "string" && farm.subcounty_unit_id.startsWith("subcounty:")
      ? farm.subcounty_unit_id
      : typeof farm.district_unit_id === "string" && farm.district_unit_id.startsWith("district:")
        ? farm.district_unit_id : "";
    if (!id) continue;
    const spatialScope = id.startsWith("subcounty:") ? "subcounty" : "district";
    const name = spatialScope === "subcounty" ? String(farm.subcounty || "") : String(farm.district_name || "");
    if (name) units.set(spatialScope + ":" + id, { admin_unit_id: id, admin_unit_name: name, spatial_scope: spatialScope });
  }
  if (!units.size) return { skipped: true, reason: "no_verified_administrative_units", unitsChecked: 0, observationsStored: 0, failed: 0 };

  const unitList = [...units.values()];
  const { data: states, error: statesError } = await db.from("administrative_satellite_collection_state")
    .select("admin_unit_id,spatial_scope,last_checked_at")
    .in("admin_unit_id", unitList.map(unit => unit.admin_unit_id));
  if (statesError) throw statesError;
  const lastChecked = new Map((states || []).map(row => [row.spatial_scope + ":" + row.admin_unit_id, row.last_checked_at]));
  const due = unitList.filter(unit => {
    const checked = lastChecked.get(unit.spatial_scope + ":" + unit.admin_unit_id);
    return !checked || Date.now() - Date.parse(checked) >= 7 * 24 * 60 * 60 * 1000;
  }).sort((a, b) => {
    const aDate = Date.parse(lastChecked.get(a.spatial_scope + ":" + a.admin_unit_id) || "1970-01-01");
    const bDate = Date.parse(lastChecked.get(b.spatial_scope + ":" + b.admin_unit_id) || "1970-01-01");
    return aDate - bDate;
  }).slice(0, 12);
  if (!due.length) return { skipped: true, reason: "all_registered_units_checked_within_7_days", unitsChecked: 0, observationsStored: 0, failed: 0 };

  const featureMaps: Partial<Record<"district" | "subcounty", Map<string, AdminBoundaryFeature>>> = {};
  for (const scope of new Set(due.map(unit => unit.spatial_scope))) featureMaps[scope] = await loadAdminBoundaryFeatures(scope);

  const fromDate = new Date(Date.now() - 180 * 24 * 60 * 60 * 1000);
  const from = fromDate.toISOString();
  const to = new Date().toISOString();
  let observationsStored = 0, failed = 0, unitsChecked = 0;
  let dateGroupsEvaluated = 0, tileScenesChecked = 0, maxCoveragePercent = 0;
  const errors: string[] = [];

  for (let offset = 0; offset < due.length; offset += 3) {
    const batch = due.slice(offset, offset + 3);
    const results = await Promise.all(batch.map(async unit => {
      const checkedAt = new Date().toISOString();
      const stateKey = {
        admin_unit_id: unit.admin_unit_id,
        admin_unit_name: unit.admin_unit_name,
        spatial_scope: unit.spatial_scope,
        last_checked_at: checkedAt,
        updated_at: checkedAt,
      };
      try {
        const feature = featureMaps[unit.spatial_scope]?.get(unit.admin_unit_id);
        if (!feature || !validateAdminGeometry(feature, unit.admin_unit_id)) {
          throw new Error("No valid matching Uganda administrative polygon was found.");
        }

        const searchResponse = await fetch("https://planetarycomputer.microsoft.com/api/stac/v1/search", {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/geo+json, application/json" },
          body: JSON.stringify({
            collections: ["sentinel-2-l2a"],
            intersects: feature.geometry,
            datetime: from + "/" + to,
            // The STAC API supports up to 1,000 results. A 100-item first
            // page can omit adjacent MGRS tiles needed for full-area coverage.
            limit: 1000,
            sortby: [{ field: "properties.datetime", direction: "desc" }],
          }),
          signal: AbortSignal.timeout(20_000),
        });
        if (!searchResponse.ok) throw new Error("Planetary Computer STAC search returned HTTP " + searchResponse.status + ".");
        const searchPayload = await searchResponse.json() as {
          features?: Array<{
            id?: string;
            properties?: {
              datetime?: string;
              "eo:cloud_cover"?: number;
              "s2:mgrs_tile"?: string;
            };
          }>;
        };
        if (!Array.isArray(searchPayload.features)) throw new Error("Planetary Computer returned an unexpected STAC search response.");

        const candidates = searchPayload.features.map(item => {
          const id = typeof item.id === "string" ? item.id : "";
          const date = typeof item.properties?.datetime === "string" ? item.properties.datetime.slice(0, 10) : "";
          const cloud = Number(item.properties?.["eo:cloud_cover"]);
          const tileId = typeof item.properties?.["s2:mgrs_tile"] === "string"
            ? item.properties["s2:mgrs_tile"]!.toUpperCase()
            : extractSatelliteTileId(id);
          return { id, date, cloud, tileId };
        }).filter(item =>
          item.id.length > 0 &&
          /^\d{4}-\d{2}-\d{2}$/.test(item.date) &&
          Number.isFinite(Date.parse(item.date + "T00:00:00Z")) &&
          Number.isFinite(item.cloud) && item.cloud >= 0 && item.cloud <= 20 &&
          item.tileId.length > 0
        );

        const expectedPolygonPixels = estimateAdministrativePixelCount(
          feature.geometry,
          Number(feature.properties?.area_km2),
          1024,
        );
        if (!expectedPolygonPixels) {
          throw new Error("Verified administrative boundary is missing a usable area estimate for satellite quality checks.");
        }

        // Keep all intersecting MGRS tiles for each selected acquisition date.
        // A single Sentinel-2 tile can cover only a fraction of a sub-county.
        // Evaluate more recent dates first. Date spacing is applied only after
        // coverage passes, so a cloudy/partial newest scene cannot suppress a
        // nearby clear acquisition.
        const sceneGroups = selectSatelliteSceneGroups(candidates, 16, 0, 6);
        const rows: Array<Record<string, any> & { observation_date: string }> = [];
        const tileFailures: string[] = [];
        let unitDateGroupsEvaluated = 0, unitTileScenesChecked = 0, unitMaxCoverage = 0;

        for (const group of sceneGroups) {
          unitDateGroupsEvaluated += 1;
          unitTileScenesChecked += group.scenes.length;
          const tileStats = await Promise.all(group.scenes.map(async scene => {
            try {
              const statsUrl = new URL("https://planetarycomputer.microsoft.com/api/data/v1/item/statistics");
              statsUrl.searchParams.set("collection", "sentinel-2-l2a");
              statsUrl.searchParams.set("item", scene.id);
              statsUrl.searchParams.append("assets", "B08");
              statsUrl.searchParams.append("assets", "B04");
              statsUrl.searchParams.set("expression", "(B08_b1-B04_b1)/(B08_b1+B04_b1)");
              // Planetary Computer Sentinel-2 COGs may lack a GDAL nodata tag.
              // Zero is no-data in the raw B04/B08 bands; the computed NDVI may still be zero.
              statsUrl.searchParams.set("nodata", "0");
              statsUrl.searchParams.set("max_size", "1024");

              const statsResponse = await fetch(statsUrl, {
                method: "POST",
                headers: { "Content-Type": "application/json", Accept: "application/geo+json, application/json" },
                body: JSON.stringify({
                  type: "FeatureCollection",
                  features: [{ type: "Feature", geometry: feature.geometry, properties: {} }],
                }),
                signal: AbortSignal.timeout(25_000),
              });
              if (!statsResponse.ok) {
                const providerDetail = (await statsResponse.text())
                  .replaceAll("https://", "[provider-url]")
                  .replaceAll("http://", "[provider-url]")
                  .split("\n").join(" ")
                  .split("\r").join(" ")
                  .trim()
                  .slice(0, 300);
                throw new Error(
                  "Planetary Computer raster statistics returned HTTP " +
                  statsResponse.status +
                  (providerDetail ? ": " + providerDetail : "."),
                );
              }

              const statsPayload = await statsResponse.json() as {
                features?: Array<{ properties?: { statistics?: Record<string, Record<string, unknown>> } }>;
                properties?: { statistics?: Record<string, Record<string, unknown>> };
              };
              const statistics = statsPayload.features?.[0]?.properties?.statistics || statsPayload.properties?.statistics || {};
              const stats = Object.values(statistics).find(value =>
                value && typeof value === "object" && Number.isFinite(Number(value.mean))
              );
              if (!stats) return null;

              const mean = Number(stats.mean);
              // The provider's valid_percent is the polygon's fill ratio inside
              // the rectangular output window, not polygon coverage. Keep it
              // for diagnostics only; use valid_pixels for the area-based check.
              const providerReportedValidPercent = Number(stats.valid_percent);
              const sampleCount = Number(stats.valid_pixels);
              const rawStandardDeviation = Number(stats.std);
              if (!Number.isFinite(mean) || mean < -1 || mean > 1 ||
                  !Number.isFinite(sampleCount) || sampleCount < 10) return null;

              return {
                itemId: scene.id,
                tileId: scene.tileId,
                date: group.date,
                cloudPercent: scene.cloud,
                mean,
                standardDeviation: Number.isFinite(rawStandardDeviation) ? rawStandardDeviation : null,
                providerReportedValidPercent: Number.isFinite(providerReportedValidPercent)
                  ? providerReportedValidPercent
                  : null,
                sampleCount: Math.floor(sampleCount),
              } satisfies SatelliteTileStatistic;
            } catch (error) {
              const message = error instanceof Error ? error.message.slice(0, 300) : "Tile statistics failed.";
              tileFailures.push(scene.id + ": " + message);
              return null;
            }
          }));

          const validTileStats = tileStats.filter(
            (value): value is SatelliteTileStatistic => value !== null,
          );
          // Calculate even rejected groups for diagnostics, but never store a
          // group unless it reaches the 60% whole-polygon coverage threshold.
          const aggregate = aggregateSatelliteTileStatistics(validTileStats, expectedPolygonPixels, 0);
          if (!aggregate) continue;
          unitMaxCoverage = Math.max(unitMaxCoverage, aggregate.coveragePercent);
          if (aggregate.coveragePercent < 60) continue;

          const groupDateMs = Date.parse(group.date + "T00:00:00Z");
          const tooCloseToAcceptedDate = rows.some((row: { observation_date: string }) => {
            const acceptedDateMs = Date.parse(row.observation_date + "T00:00:00Z");
            return Math.abs(groupDateMs - acceptedDateMs) < 12 * 86_400_000;
          });
          if (tooCloseToAcceptedDate) continue;

          rows.push({
            admin_unit_id: unit.admin_unit_id,
            admin_unit_name: unit.admin_unit_name,
            spatial_scope: unit.spatial_scope,
            observation_date: group.date,
            period_start: group.date,
            period_end: group.date,
            index_name: "NDVI",
            mean_value: aggregate.mean,
            standard_deviation: aggregate.standardDeviation,
            valid_pixel_percent: aggregate.coveragePercent,
            cloud_percent: aggregate.cloudPercent,
            sample_count: aggregate.sampleCount,
            spatial_resolution_m: null,
            source: "Microsoft Planetary Computer Sentinel-2 L2A",
            source_product: "sentinel-2-l2a",
            provider_metadata: {
              provider: "Microsoft Planetary Computer",
              provider_item_id: aggregate.itemIds[0] || null,
              provider_item_ids: aggregate.itemIds,
              provider_tile_ids: aggregate.tileIds,
              tile_count: aggregate.tileIds.length,
              scene_cloud_percent: aggregate.cloudPercent,
              scene_cloud_filter_percent: 20,
              aggregation_method: "sample-count-weighted aggregation across distinct MGRS tiles",
              expected_polygon_pixels: expectedPolygonPixels,
              provider_valid_percent_by_tile: validTileStats.map(tile => ({
                tile_id: tile.tileId,
                valid_percent: tile.providerReportedValidPercent,
              })),
              statistics_max_size: 1024,
              nominal_source_resolution_m: 10,
              statistics_max_dimension_pixels: 1024,
              effective_summary_resolution: "Variable by administrative polygon size; not 10m",
              expression: "(B08-B04)/(B08+B04)",
              valid_pixel_metric: "Valid pixel count divided by estimated polygon pixel count using boundary area and the 1024-pixel output scale; capped at 100. Provider valid_percent is only the polygon fill ratio of its rectangular output window.",
              source_nodata_handling: "Raw B04/B08 zero values are masked as source no-data; computed NDVI zero remains valid.",
              minimum_polygon_coverage_percent: 60,
              cloud_masking: "Scene-level eo:cloud_cover <= 20%; no per-pixel SCL cloud/shadow mask applied",
              temporal_sampling: "Up to 8 acquisition dates, at least 12 days apart; all selected intersecting MGRS tiles",
              tile_request_failures: tileFailures.length,
              boundary_source: "uganda-locale / Uganda Open Data, CC BY 4.0",
              boundary_source_url: "https://opendata.ssmusoke.dev/public/datasets/administrative-boundaries",
            },
          });
          if (rows.length >= 8) break;
        }
        if (rows.length) {
          const { error: upsertError } = await db.from("administrative_satellite_observations")
            .upsert(rows, { onConflict: "admin_unit_id,spatial_scope,observation_date,index_name" });
          if (upsertError) throw upsertError;
        }
        const stateUpdate = {
          ...stateKey,
          last_success_at: rows.length ? new Date().toISOString() : null,
          last_error: rows.length ? null : (tileFailures.length
            ? ("No selected date reached 60% polygon coverage; max coverage " +
              unitMaxCoverage.toFixed(1) + "% across " + unitDateGroupsEvaluated +
              " dates; " + tileFailures.length + " tile request(s) failed. " + tileFailures[0]).slice(0, 350)
            : ("No date group met 60% polygon coverage; max observed " +
              unitMaxCoverage.toFixed(1) + "% across " + unitDateGroupsEvaluated +
              " dates and " + unitTileScenesChecked + " tile scenes.").slice(0, 350)),
        };
        const { error: stateError } = await db.from("administrative_satellite_collection_state")
          .upsert(stateUpdate, { onConflict: "admin_unit_id,spatial_scope" });
        if (stateError) throw stateError;
        return {
          checked: 1,
          stored: rows.length,
          failed: 0,
          dateGroupsEvaluated: unitDateGroupsEvaluated,
          tileScenesChecked: unitTileScenesChecked,
          maxCoveragePercent: Number(unitMaxCoverage.toFixed(2)),
          message: rows.length ? undefined : stateUpdate.last_error,
        };
      } catch (error) {
        const message = error instanceof Error ? error.message.slice(0, 350) : "Satellite collection failed.";
        await db.from("administrative_satellite_collection_state")
          .upsert({ ...stateKey, last_error: message }, { onConflict: "admin_unit_id,spatial_scope" });
        return { checked: 1, stored: 0, failed: 1, message };
      }
    }));
    for (const result of results) {
      unitsChecked += result.checked;
      observationsStored += result.stored;
      failed += result.failed;
      if ("dateGroupsEvaluated" in result && typeof result.dateGroupsEvaluated === "number") {
        dateGroupsEvaluated += result.dateGroupsEvaluated;
      }
      if ("tileScenesChecked" in result && typeof result.tileScenesChecked === "number") {
        tileScenesChecked += result.tileScenesChecked;
      }
      if ("maxCoveragePercent" in result && typeof result.maxCoveragePercent === "number") {
        maxCoveragePercent = Math.max(maxCoveragePercent, result.maxCoveragePercent);
      }
      if ("message" in result && typeof result.message === "string" && result.message) errors.push(result.message);
    }
  }
  return {
    skipped: false,
    provider: "microsoft_planetary_computer",
    unitsChecked,
    observationsStored,
    failed,
    dateGroupsEvaluated,
    tileScenesChecked,
    maxCoveragePercent: Number(maxCoveragePercent.toFixed(2)),
    errors: errors.slice(0, 5),
  };
}


async function collectAppEearsHlsObservations() {
  const username = Deno.env.get("EARTHDATA_USERNAME") || "";
  const password = Deno.env.get("EARTHDATA_PASSWORD") || "";
  if (!username || !password) {
    return { skipped: true, reason: "earthdata_credentials_not_configured", tasksSubmitted: 0, observationsStored: 0, failed: 0 };
  }

  const { data: farms, error: farmsError } = await db.from("farms")
    .select("district_unit_id,district_name,subcounty_unit_id,subcounty,location_verification_status")
    .eq("location_verification_status", "verified")
    .limit(2000);
  if (farmsError) throw farmsError;

  const units = new Map<string, { admin_unit_id: string; admin_unit_name: string; spatial_scope: "district" | "subcounty" }>();
  for (const farm of farms || []) {
    const id = typeof farm.subcounty_unit_id === "string" && farm.subcounty_unit_id.startsWith("subcounty:")
      ? farm.subcounty_unit_id
      : typeof farm.district_unit_id === "string" && farm.district_unit_id.startsWith("district:")
        ? farm.district_unit_id : "";
    if (!id) continue;
    const spatialScope = id.startsWith("subcounty:") ? "subcounty" : "district";
    const name = spatialScope === "subcounty" ? String(farm.subcounty || "") : String(farm.district_name || "");
    if (name) units.set(spatialScope + ":" + id, { admin_unit_id: id, admin_unit_name: name, spatial_scope: spatialScope });
  }
  if (!units.size) return { skipped: true, reason: "no_verified_administrative_units", tasksSubmitted: 0, observationsStored: 0, failed: 0 };

  const token = await appEearsLogin(username, password);
  const layers = await resolveHlsNdviLayers(token);
  const unitList = [...units.values()].slice(0, 12);
  const { data: taskRows, error: taskError } = await db.from("administrative_satellite_appeears_tasks")
    .select("*")
    .in("admin_unit_id", unitList.map(unit => unit.admin_unit_id));
  if (taskError) throw taskError;
  const taskByKey = new Map((taskRows || []).map(row => [row.spatial_scope + ":" + row.admin_unit_id, row]));

  const scopes = [...new Set(unitList.map(unit => unit.spatial_scope))];
  const featureMaps: Partial<Record<"district" | "subcounty", Map<string, AdminBoundaryFeature>>> = {};
  for (const scope of scopes) featureMaps[scope] = await loadAdminBoundaryFeatures(scope);

  const now = new Date();
  const endDate = new Date(now.getTime() - 5 * 86_400_000);
  const startDate = new Date(endDate.getTime() - 90 * 86_400_000);
  const isoDate = (date: Date) => date.toISOString().slice(0, 10);
  const start = isoDate(startDate), end = isoDate(endDate);
  let tasksSubmitted = 0, observationsStored = 0, tasksPolled = 0, failed = 0;
  const maxNewTasksPerRun = 3;
  const errors: string[] = [];

  for (const unit of unitList) {
    const key = unit.spatial_scope + ":" + unit.admin_unit_id;
    const existing = taskByKey.get(key);
    const taskId = typeof existing?.task_id === "string" ? existing.task_id : "";
    const active = taskId && ["submitted", "running", "queued"].includes(String(existing?.task_status));
    try {
      if (active) {
        tasksPolled++;
        const statusPayload = await getAppEearsTaskStatus(token, taskId);
        const status = String(statusPayload.status || statusPayload.task_status || "unknown").toLowerCase();
        if (status === "done" || status === "complete" || status === "completed") {
          const files = await getAppEearsBundle(token, taskId);
          // AppEEARS HLS-VI area bundles return GeoTIFF rasters, not summary CSVs.
          // Clip valid NDVI pixel centres to the verified administrative polygon.
          const rasterFiles = files.filter(file =>
            /\.tif(?:f)?$/i.test(file.file_name) && /_NDVI_/i.test(file.file_name)
          );
          if (!rasterFiles.length) {
            await db.from("administrative_satellite_appeears_tasks").update({
              task_status: "failed",
              last_checked_at: new Date().toISOString(),
              last_error: "Completed AppEEARS task contained no NDVI GeoTIFF. Files=" +
                JSON.stringify(files.slice(0, 12).map(file => file.file_name)).slice(0, 320),
              updated_at: new Date().toISOString(),
            }).eq("admin_unit_id", unit.admin_unit_id).eq("spatial_scope", unit.spatial_scope);
            continue;
          }

          const feature = featureMaps[unit.spatial_scope]?.get(unit.admin_unit_id);
          if (!feature || !validateAdminGeometry(feature, unit.admin_unit_id)) {
            throw new Error("No valid matching Uganda administrative polygon was found for completed HLS results.");
          }
          const areaKm2 = Number(feature.properties?.area_km2);
          if (!Number.isFinite(areaKm2) || areaKm2 <= 0) throw new Error("Administrative boundary is missing a valid area estimate.");
          const expectedPixels = areaKm2 * 1_000_000 / 900;
          const rowsByDate = new Map<string, {
            count: number; sum: number; sumSquares: number; products: Set<string>; files: string[];
          }>();

          const rasterOffsetMatch = String(existing?.last_error || "").match(/^raster_batch_offset:(\d+)$/);
          const rasterOffset = rasterOffsetMatch ? Number(rasterOffsetMatch[1]) : 0;
          const sortedRasterFiles = [...rasterFiles].sort((left, right) =>
            (right.file_name.match(/_(\d{8})T/i)?.[1] || "").localeCompare(
              left.file_name.match(/_(\d{8})T/i)?.[1] || ""
            )
          );
          const latestRasterFiles = sortedRasterFiles.slice(rasterOffset, rasterOffset + 4);
          for (const file of latestRasterFiles) {
            const dateMatch = file.file_name.match(/_(\d{4})(\d{2})(\d{2})T/i);
            if (!dateMatch) continue;
            const observationDate = dateMatch.slice(1).join("-");
            if (!/^\d{4}-\d{2}-\d{2}$/.test(observationDate)) continue;
            const ageDays = (Date.now() - Date.parse(observationDate + "T00:00:00Z")) / 86_400_000;
            if (ageDays < -1 || ageDays > 120) continue;

            const rasterSource = typeof file.s3_url === "string" && file.s3_url.startsWith("https://")
              ? file.s3_url
              : await downloadAppEearsRaster(token, taskId, file.file_id);
            const summary = await summarizeHlsNdviGeoTiff(rasterSource, feature.geometry as { type: string; coordinates: unknown });
            if (summary.count < 10) continue;
            const current = rowsByDate.get(observationDate) || {
              count: 0, sum: 0, sumSquares: 0, products: new Set<string>(), files: [],
            };
            current.count += summary.count;
            current.sum += summary.mean * summary.count;
            current.sumSquares += (summary.standardDeviation ** 2 + summary.mean ** 2) * summary.count;
            const productMatch = file.file_name.match(/(HLS(?:L30|S30)_VI\.\d+)/i);
            if (productMatch) current.products.add(productMatch[1].toUpperCase());
            current.files.push(file.file_name.slice(-100));
            rowsByDate.set(observationDate, current);
          }

          const rows = [...rowsByDate.entries()].flatMap(([observationDate, stats]) => {
            const coverage = Math.min(100, stats.count / expectedPixels * 100);
            if (coverage < 60 || stats.count < 10) return [];
            const mean = stats.sum / stats.count;
            if (!Number.isFinite(mean) || mean < -1 || mean > 1) return [];
            const variance = Math.max(0, stats.sumSquares / stats.count - mean * mean);
            const products = [...stats.products];
            return [{
              admin_unit_id: unit.admin_unit_id,
              admin_unit_name: unit.admin_unit_name,
              spatial_scope: unit.spatial_scope,
              observation_date: observationDate,
              period_start: observationDate,
              period_end: observationDate,
              index_name: "NDVI",
              mean_value: mean,
              standard_deviation: Math.sqrt(variance),
              valid_pixel_percent: Number(coverage.toFixed(2)),
              cloud_percent: null,
              sample_count: stats.count,
              spatial_resolution_m: 30,
              source: "NASA AppEEARS HLS Vegetation Indices",
              source_product: products.join("+") || "NASA_HLS_VI",
              provider_metadata: {
                provider: "NASA LP DAAC AppEEARS",
                appEears_task_id: taskId,
                products,
                layer: "NDVI",
                nominal_source_resolution_m: 30,
                processing: "GeoTIFF NDVI pixels transformed from declared raster CRS and clipped by pixel-centre inclusion against the verified Uganda administrative polygon",
                invalid_pixel_handling: "HLS-VI fill/no-data pixels excluded; only finite NDVI values in [-1,1] counted",
                expected_polygon_pixels: Math.round(expectedPixels),
                valid_polygon_pixels: stats.count,
                minimum_polygon_coverage_percent: 60,
                cloud_percent: "Not estimated separately; invalid HLS-VI pixels are excluded by the product quality mask",
                tile_files: stats.files,
                administrative_boundary_source: "uganda-locale / Uganda Open Data, CC BY 4.0",
              },
            } as Record<string, unknown> & { sample_count: number }];
          });
          if (rows.length) {
            const { error: upsertError } = await db.from("administrative_satellite_observations")
              .upsert(rows, { onConflict: "admin_unit_id,spatial_scope,observation_date,index_name" });
            if (upsertError) throw upsertError;
            observationsStored += rows.length;
          }
          const hasMoreRasterBatches = rasterOffset + latestRasterFiles.length < sortedRasterFiles.length;
          await db.from("administrative_satellite_appeears_tasks").update({
            task_status: hasMoreRasterBatches ? "running" : "done",
            last_checked_at: new Date().toISOString(),
            completed_at: hasMoreRasterBatches ? null : new Date().toISOString(),
            last_error: hasMoreRasterBatches
              ? "raster_batch_offset:" + (rasterOffset + latestRasterFiles.length)
              : rows.length ? null : "Task completed, but no observation met the minimum 60% polygon coverage and validity checks.",
            updated_at: new Date().toISOString(),
          }).eq("admin_unit_id", unit.admin_unit_id).eq("spatial_scope", unit.spatial_scope);
        } else if (["failed", "error", "cancelled", "expired"].includes(status)) {
          await db.from("administrative_satellite_appeears_tasks").update({
            task_status: "failed",
            last_checked_at: new Date().toISOString(),
            last_error: ("NASA AppEEARS task status: " + status).slice(0, 350),
            updated_at: new Date().toISOString(),
          }).eq("admin_unit_id", unit.admin_unit_id).eq("spatial_scope", unit.spatial_scope);
        } else {
          await db.from("administrative_satellite_appeears_tasks").update({
            task_status: "running",
            last_checked_at: new Date().toISOString(),
            last_error: null,
            updated_at: new Date().toISOString(),
          }).eq("admin_unit_id", unit.admin_unit_id).eq("spatial_scope", unit.spatial_scope);
        }
        continue;
      }

      if (tasksSubmitted >= maxNewTasksPerRun) continue;
      const lastSubmitted = existing?.submitted_at ? Date.parse(String(existing.submitted_at)) : 0;
      if (lastSubmitted && Date.now() - lastSubmitted < 7 * 86_400_000) continue;
      const feature = featureMaps[unit.spatial_scope]?.get(unit.admin_unit_id);
      if (!feature || !validateAdminGeometry(feature, unit.admin_unit_id)) {
        throw new Error("No valid matching Uganda administrative polygon was found.");
      }
      const taskName = "Omulimi HLS " + unit.spatial_scope + " " + unit.admin_unit_id + " " + end;
      const payload = buildHlsAreaTask(taskName, feature as { type: "Feature"; geometry: unknown; properties?: Record<string, unknown> }, layers, start, end);
      const submittedTaskId = await submitAppEearsTask(token, payload);
      const { error: saveError } = await db.from("administrative_satellite_appeears_tasks").upsert({
        admin_unit_id: unit.admin_unit_id,
        spatial_scope: unit.spatial_scope,
        admin_unit_name: unit.admin_unit_name,
        task_id: submittedTaskId,
        task_status: "submitted",
        start_date: start,
        end_date: end,
        submitted_at: new Date().toISOString(),
        last_checked_at: new Date().toISOString(),
        completed_at: null,
        last_error: null,
        updated_at: new Date().toISOString(),
      }, { onConflict: "admin_unit_id,spatial_scope" });
      if (saveError) throw saveError;
      tasksSubmitted++;
    } catch (error) {
      failed++;
      const message = error instanceof Error ? error.message.slice(0, 300) : String(error ?? "Unknown error").slice(0, 300);
      errors.push(unit.admin_unit_id + ": " + message);
      await db.from("administrative_satellite_appeears_tasks").upsert({
        admin_unit_id: unit.admin_unit_id,
        spatial_scope: unit.spatial_scope,
        admin_unit_name: unit.admin_unit_name,
        task_status: "failed",
        start_date: start,
        end_date: end,
        last_checked_at: new Date().toISOString(),
        last_error: message,
        updated_at: new Date().toISOString(),
      }, { onConflict: "admin_unit_id,spatial_scope" });
    }
  }

  return {
    skipped: false,
    provider: "NASA LP DAAC AppEEARS HLS-VI",
    unitsConsidered: unitList.length,
    tasksSubmitted,
    tasksPolled,
    observationsStored,
    failed,
    errors: errors.slice(0, 5),
  };
}

async function expireStaleItems() {
  const { data, error } = await db.from("agri_intelligence_items")
    .update({ verification_status: "expired", is_published: false })
    .not("expires_at", "is", null)
    .lte("expires_at", new Date().toISOString())
    .neq("verification_status", "expired")
    .select("id");
  if (error) throw error;
  return data?.length || 0;
}

Deno.serve(async (request: Request) => {
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);

  const authorization = request.headers.get("Authorization") || "";
  const supplied = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (supplied.length < 32 || supplied.length > 256) {
    return json({ error: "Scheduled collection is not authorised." }, 401);
  }

  try {
    const { data: credential, error } = await db
      .from("watchdog_cron_auth")
      .select("token_hash")
      .eq("id", true)
      .maybeSingle();

    if (error) throw error;
    if (!credential?.token_hash) return json({ error: "Scheduled collection is not configured." }, 503);

    const actualHash = await sha256Hex(supplied);
    if (!constantTimeEqual(actualHash, credential.token_hash)) {
      return json({ error: "Scheduled collection is not authorised." }, 401);
    }

    let eonet = {
      checked: 0, inserted: 0, duplicates: 0, changed: 0,
      skippedWithoutGeography: 0,
      skippedNotAgricultureRelevant: 0,
      scopeCounts: { national: 0, region: 0, global: 0 },
    };
    let rss = { checked: 0, inserted: 0, duplicates: 0, failed: 0 };
    let dms = { checked: 0, inserted: 0, duplicates: 0, changed: 0, skippedExpired: 0 };
    let fews = { checked: 0, inserted: 0, duplicates: 0, changed: 0, failed: 0, skippedStale: 0 };
    let satellite: { skipped: boolean; reason?: string; unitsChecked: number; observationsStored: number; failed: number; errors?: string[] } = { skipped: true, reason: "not_run", unitsChecked: 0, observationsStored: 0, failed: 0 };
    let appeears: Record<string, unknown> = { skipped: true, reason: "not_run" };
    let failed = 0;
    try { eonet = await collectEonet(); }
    catch (error) { failed++; console.error("NASA EONET collection failed:", error instanceof Error ? error.message : "Unknown error"); }
    try { dms = await collectUgandaDmsCapAlerts(); }
    catch (error) { failed++; console.error("Uganda DMS CAP collection failed:", error instanceof Error ? error.message : "Unknown error"); }
    try { fews = await collectFewsNetMarketPrices(); }
    catch (error) { failed++; console.error("FEWS NET market collection failed:", error instanceof Error ? error.message : "Unknown error"); }
    try { rss = await collectApprovedRss(); }
    catch (error) { failed++; console.error("Approved RSS collection failed:", error instanceof Error ? error.message : "Unknown error"); }
    try { satellite = await collectSatelliteCropObservations(); }
    catch (error) { failed++; console.error("Satellite crop collection failed:", error instanceof Error ? error.message : "Unknown error"); }
    try { appeears = await collectAppEearsHlsObservations(); }
    catch (error) {
      failed++;
      const message = error instanceof Error ? error.message.slice(0, 500) : "Unknown NASA AppEEARS error";
      appeears = { skipped: true, reason: "collector_error", failed: 1, errors: [message] };
      console.error("NASA AppEEARS HLS collection failed:", message);
    }
    let expired = 0;
    try { expired = await expireStaleItems(); }
    catch (error) { failed++; console.error("Intelligence expiry sweep failed:", error instanceof Error ? error.message : "Unknown error"); }
    return json({
      ok: failed === 0 && rss.failed === 0 && Number(appeears.failed || 0) === 0,
      checked: eonet.checked + dms.checked + fews.checked + rss.checked,
      inserted: eonet.inserted + dms.inserted + fews.inserted + rss.inserted,
      duplicates: eonet.duplicates + dms.duplicates + fews.duplicates + rss.duplicates,
      failed: failed + fews.failed + rss.failed + Number(appeears.failed || 0),
      sources: {
        nasa_eonet: eonet,
        uganda_dms_cap: dms,
        fews_net_market_prices: fews,
        approved_rss: rss,
        satellite_crop_intelligence: satellite,
        nasa_appeears_hls: appeears,
      },
      expired,
      changed: eonet.changed || 0,
      skippedWithoutGeography: eonet.skippedWithoutGeography || 0,
      skippedNotAgricultureRelevant: eonet.skippedNotAgricultureRelevant || 0,
      geographyScopeCounts: eonet.scopeCounts || { national: 0, region: 0, global: 0 },
      completedAt: new Date().toISOString(),
    });
  } catch (error) {
    console.error("Watchdog collector failed:", error instanceof Error ? error.message : "Unknown error");
    return json({ error: "Scheduled collection failed." }, 500);
  }
});
