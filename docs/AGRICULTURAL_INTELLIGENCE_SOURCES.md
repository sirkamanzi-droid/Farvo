# Omulimi Agricultural Intelligence Sources

This is the initial source registry for Omulimi's unified agricultural intelligence capability. It is a catalogue and permission-control layer, not a claim that every source is already being polled.

## Access states

- `approved`: the general source or dataset has a reuse route that appears suitable, but the specific endpoint, dataset licence, attribution and production access still need to be configured and checked.
- `review_required`: public information exists, but the official feed/API, automated access rules or dataset terms have not yet been confirmed.
- `permission_pending`: do not automate collection or AI processing until the publisher/provider grants the necessary permission or a suitable licence is obtained.
- `blocked`: do not ingest.

No source is enabled by default. A source must have a verified endpoint, documented access conditions, a polling interval and a named owner before it is activated.

## Seeded source registry

| Source | Category | Initial access state | Intended information |
|---|---|---|---|
| Uganda Media Centre | Government | Review required | Official announcements, programmes and agriculture-related news |
| MAAIF | Government | Review required | Agricultural policy, disease notices, programmes and statistics |
| NARO | Research | Review required | Ugandan research, crop/livestock innovations, training and opportunities |
| NIFAMIS | Government | Review required | Agriculture, crop/livestock statistics and advisory datasets |
| FEWS NET | Markets | Approved public API route; market-price adapter enabled with attribution and third-party rights review | Uganda and neighbouring East African market-price observations, food security and trade context |
| FAO | Development/statistics | Approved route; dataset review pending | Agricultural statistics, livestock and food security |
| ICPAC | Climate | Review required | East African climate outlooks and early warnings |
| Uganda Department of Meteorological Services (DMS) | Climate / official alerts | Approved public CAP endpoint | Active official weather warnings, severity, affected area names and validity periods |
| NASA Earthdata/GIBS | Earth observation | Approved route; dataset setup pending | Satellite observations and environmental indicators |
| NASA EONET | Earth observation | Approved metadata API; endpoint setup pending | Near-real-time natural-event metadata and event geometry |
| Copernicus Data Space | Earth observation | Approved route; dataset setup pending | Sentinel imagery and environmental observations |
| Daily Monitor | News | Permission pending | Ugandan news and business developments with agricultural relevance |
| New Vision | News | Permission pending | Ugandan news, agriculture and policy |
| BBC News | News | Permission pending | Africa and global developments relevant to farmers |
| Reuters | News | Permission pending | Business, commodities and international developments |
| CABI | Research | Permission pending | Crop protection, pests and plant disease knowledge |


## Uganda and transboundary plant-health source network

The following official source references are registered in production but intentionally remain disabled with `review_required` access status:

| Source | Role | Current boundary |
|---|---|---|
| MAAIF Department of Crop Protection | National crop pest/disease surveillance, outbreak investigation and epidemiological reporting | Official mandate/reference page only; no public structured alert feed verified |
| MAAIF Crop Pest Control Knowledge / Plantwise | Plant-health reference and extension knowledge | Knowledge route, not a live outbreak feed; CABI/Plantwise content rights need review |
| MAAIF NFASS statistics | National crop, livestock and fisheries statistics | Statistics landing page; dataset/API access and reuse terms need review |
| NARO official news | Ugandan crop/livestock research, varieties, technologies and opportunities | Official news site identified; machine-readable feed and reuse terms not yet verified |
| FAO Desert Locust Information Service / Locust Watch | Global and regional locust situation reports, forecasts and early warnings | FAO describes daily monitoring and monthly/six-week products; no automated endpoint configured |
| FAO EMPRES-i global | Global animal-disease event context | Event-based reporting has non-reporting bias; public information page is not an API licence |

These entries improve source discovery and administrative readiness; they are **not live collectors**. They must not be marked approved or enabled until the exact endpoint, data-use terms, attribution, polling cadence and country/geographic semantics have been checked. In particular, MAAIF's published description of its surveillance mandate is not itself a report of a current outbreak. FAO EMPRES-i's lack of an event for a location or period must never be interpreted as proof that no disease is present.

Primary source references:
- MAAIF Department of Crop Protection: https://www.agriculture.go.ug/department-of-crop-protection/
- MAAIF Plant Health / Plantwise collaboration: https://www.agriculture.go.ug/pest-control-knowledge/
- MAAIF NFASS statistics: https://www.agriculture.go.ug/statistics/
- NARO official news: https://news.naro.go.ug/
- FAO Locust Watch: https://www.fao.org/locust-watch/en
- FAO EMPRES-i data limitations and provenance: https://data.apps.fao.org/static/sites/empres-i/about.html


## Ingestion rules

1. Prefer official APIs, documented open datasets and publisher-provided feeds.
2. Do not scrape or process publisher content where terms prohibit it.
3. Store source metadata, article title, canonical link, publication/retrieval dates and a short permitted summary; do not mirror full copyrighted articles.
4. Treat a news report as a lead. Consequential claims need corroboration from primary or independent credible sources.
5. Keep publication date separate from retrieval date. Expired opportunities and stale market prices must not be presented as current.
6. Match both geography and registered farm assets. Farmer-facing alerts require country_code=UG; global records remain context only and non-Ugandan market records cannot notify Ugandan farms. National coverage is limited to Uganda, while regional/district/local alerts must match their stated administrative coverage. Registered crop/livestock relevance is checked before notification.
7. Satellite observations must retain dataset, acquisition date, spatial resolution and uncertainty. They are not proof of crop disease.
8. No source is allowed to publish directly to farmers without validation, deduplication and expiry checks.

## Current implementation boundary

The database now contains the source registry, evidence-item model and farm-scoped notification model. The app has an in-app notification drawer. An admin-protected RSS collector imports only explicitly enabled, approved publisher feeds into an unpublished review queue. An admin/MFA-protected publish endpoint requires verification notes and explicit geographic coverage, then matches the item against registered crops and livestock to create farm-scoped notifications. The first seeded sources are all disabled because actual feed/API endpoints and licences still need configuration. The MFA-protected Command Centre now includes source endpoint/access controls, an approved-feed collection action, an unpublished evidence review queue, and a verification/geography/asset publishing form. Source review actions are audited. Kato also receives only published, verified, unexpired intelligence items matched against the selected farm's geographic coverage and registered crops/livestock. Kato is instructed to identify the source and publication date, treat reports as evidence rather than proof of a farm condition, and avoid inventing alerts when no matching item exists. If this optional intelligence lookup fails, Kato's normal farm guidance continues without it. NASA EONET v3 is registered separately from NASA Earthdata/GIBS and supported as a structured API adapter. It imports open natural-event records into the unpublished review queue with event IDs, categories, source attribution and geometry metadata. The geography is deliberately left for human review; NASA event geometry is not automatically converted into a farm-level diagnosis or district alert. FEWS NET's documented public REST API is registered but its market-series field mapping and Uganda dataset coverage still need validation before enabling ingestion. A secret-protected scheduled-run endpoint is available. A 256-bit bearer secret is stored in Supabase Vault, while only its SHA-256 hash is held in a service-role-only table. The hourly Supabase Cron job is registered in production but deliberately inactive until the Vercel runner is deployed and verified. Its database schedule is `0 * * * *` (top of each UTC hour). Watchdog Web Push delivery remains follow-on work. Existing crop-care push delivery remains separate.


## Scheduled collection

The production Supabase project runs `watchdog-collector`, a deployed Supabase Edge Function. It validates a random bearer secret against a SHA-256 hash stored in the service-role-only `watchdog_cron_auth` table. The original bearer secret is stored in Supabase Vault as `watchdog_cron_secret`.

The production Supabase Cron job `omulimi-watchdog-collection` is active on `0 * * * *` (at the start of every UTC hour). It calls the Edge Function directly through `pg_net` with a 90-second request timeout, so the multi-source collection can finish without being cut off by the shorter default timeout and scheduled monitoring does not depend on a Vercel deployment. The collection run includes global NASA EONET discovery, Uganda DMS CAP active alerts and any explicitly enabled approved RSS sources.

The collector:
- Polls the approved, enabled NASA EONET v3 source for open events from the last 30 days, without restricting collection to Uganda. This provides global event discovery rather than a Uganda-only feed.
- Filters EONET to hazard categories with plausible agricultural or climate relevance (wildfires, severe storms, floods, droughts, volcanoes, landslides, dust/haze and extreme temperatures). Unrelated catalogue categories such as individual iceberg tracking are skipped.
- Assigns only a broad monitoring scope from the latest event geometry: `national` when it intersects the Uganda screening area, `region` when it intersects a broad East Africa screening area, and `global` otherwise. Events without usable coordinates are skipped. This is a screening classification, not an exact country, district or farm-impact determination.
- Retains global events as unpublished context only. Global or regional scope does not establish that an event affects Uganda; human review and corroborating agricultural evidence are required before publication to farmers.
- Stores a bounded observation history for each EONET event, detects changes in its observed geometry/categories, and refreshes `last_seen_at` without creating duplicate event records. The latest ten distinct snapshots are retained in item metadata.
- Polls the official Uganda DMS CAP active-alert endpoint. It stores alert severity, area names, validity dates and official CAP links; expired alerts are skipped and active alerts remain unpublished until an administrator maps the alert area to Omulimi farm geography.
- Polls approved, enabled RSS sources with HTTPS and publisher-domain validation, redirect checks, response-size limits and duplicate detection.
- Keeps all new evidence unpublished for administrator review. Event geometry is a screening signal, not proof of an exact district or agricultural impact.
- Expires stale intelligence hourly. Default expiry windows are 7 days for market items, 14 days for threats/environment items, 30 days for news/opportunities, and 180 days for research. Opportunity publication still requires a specific future closing/review date.

FEWS NET's documented public REST API is now configured for market-price monitoring across Uganda and six neighbouring East African countries. The adapter records dated observations and provider metadata; currency and physical measurement units are kept separate, missing currency is never inferred, and provider revisions are retained in a bounded history. It does not claim prices are live, does not generate forecasts, and does not publish automatically. FEWS NET's data-use policy permits API access with attribution but warns that some underlying datasets may carry separate third-party restrictions, so each item retains a provider-rights review flag.\n\nThe NASA EONET adapter is now a global discovery feed with broad global, regional and national classification. It filters out unrelated event categories, preserves ongoing-event observations and detects changes. Its results remain unpublished until reviewed. A first production collection stored 39 events before the relevance filter was added; those existing records remain unverified and unpublished for administrator review. Subsequent collections apply the category filter. The separate NASA Earthdata/GIBS source remains disabled until a specific dataset and workflow are selected. Uganda DMS provides a public, unauthenticated CAP early-warning feed and a documented JSON active-alert endpoint. Omulimi stores alert severity, area names, validity dates and official CAP links. These broad area names are not automatically treated as exact farm locations; every alert remains unpublished until an administrator reviews its geographic coverage.

The Vercel `/api/watchdog/cron` endpoint remains in the repository but is not used by the active production schedule.


## Farmer communication guardrails (reservation layer)

Production now has a service-role-only `farmer_intelligence_delivery_log` and atomic `reserve_farmer_intelligence_delivery` database function. Before a future delivery worker can reserve a message, the function requires:
- a farmer profile with explicit proactive-contact consent;
- the requested channel to match the farmer's saved preferred channel;
- a farm owned by that farmer;
- an intelligence item that is published, verified and not expired;
- no routine proactive reservation for that farmer in the previous seven days.

The urgent exception is separate: it is limited to verified, published threat items whose metadata has an explicit `urgent_approved=true` review decision. Global monitoring records are never directly matched to farms; an administrator must first verify and narrow coverage to Uganda. A caller cannot create the exception merely by setting the function argument. Reservations are serialized per farmer and idempotent per farmer/farm/item/channel.

**Current delivery boundary:** the intelligence publication path now uses the reservation function before creating an in-app inbox notification. A successful reservation is marked `sent` only after the inbox row is created; this means queued in the app, not confirmed read. The reservation checks explicit proactive consent, the farmer's `in_app` preference, farm ownership, current verified publication, idempotency and the rolling seven-day limit. The database limit also checks older `farmer_notifications` rows so legacy alerts cannot bypass the throttle. Push, WhatsApp and SMS are not dispatched by this worker and remain disabled until their provider integrations, STOP/revocation handling and delivery receipts are implemented. No existing farmer preferences are changed, and tests must not send real farmer messages.
