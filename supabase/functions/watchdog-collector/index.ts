import { createClient } from "npm:@supabase/supabase-js@2.117.3";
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
      .replace(/<[^>]+>/g, " ").replace(/\\s+/g, " ").trim().slice(0, 500);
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
    let failed = 0;
    try { eonet = await collectEonet(); }
    catch (error) { failed++; console.error("NASA EONET collection failed:", error instanceof Error ? error.message : "Unknown error"); }
    try { dms = await collectUgandaDmsCapAlerts(); }
    catch (error) { failed++; console.error("Uganda DMS CAP collection failed:", error instanceof Error ? error.message : "Unknown error"); }
    try { fews = await collectFewsNetMarketPrices(); }
    catch (error) { failed++; console.error("FEWS NET market collection failed:", error instanceof Error ? error.message : "Unknown error"); }
    try { rss = await collectApprovedRss(); }
    catch (error) { failed++; console.error("Approved RSS collection failed:", error instanceof Error ? error.message : "Unknown error"); }
    let expired = 0;
    try { expired = await expireStaleItems(); }
    catch (error) { failed++; console.error("Intelligence expiry sweep failed:", error instanceof Error ? error.message : "Unknown error"); }
    return json({
      ok: failed === 0 && rss.failed === 0,
      checked: eonet.checked + dms.checked + fews.checked + rss.checked,
      inserted: eonet.inserted + dms.inserted + fews.inserted + rss.inserted,
      duplicates: eonet.duplicates + dms.duplicates + fews.duplicates + rss.duplicates,
      failed: failed + fews.failed + rss.failed,
      sources: {
        nasa_eonet: eonet,
        uganda_dms_cap: dms,
        fews_net_market_prices: fews,
        approved_rss: rss,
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
