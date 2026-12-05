-- Register official national crop-protection, research and agricultural-statistics
-- sources plus global locust/animal-disease early-warning references.
-- All are deliberately disabled until endpoint, data rights and update cadence
-- are independently verified. This migration does not enable automated scraping.

insert into public.agri_sources
  (source_key, name, source_kind, homepage_url, access_method, access_status,
   country_code, topic_tags, commercial_use_notes, enabled)
values
  (
    'maaif_crop_protection',
    'MAAIF Department of Crop Protection',
    'government',
    'https://www.agriculture.go.ug/department-of-crop-protection/',
    'website_review',
    'review_required',
    'UG',
    array['crop_protection','pest_surveillance','plant_disease','outbreak_reporting','extension'],
    'Official department mandate and reference page. MAAIF describes national crop pest and disease surveillance, outbreak investigation and epidemiological reporting. No structured public alert feed has been verified; do not scrape or publish claims from this page. Confirm data access and reuse with MAAIF before automated ingestion.',
    false
  ),
  (
    'maaif_plant_health_knowledge',
    'MAAIF Crop Pest Control Knowledge / Plantwise',
    'government',
    'https://www.agriculture.go.ug/pest-control-knowledge/',
    'website_review',
    'review_required',
    'UG',
    array['plant_health','crop_pests','crop_diseases','plantwise','diagnostics','extension'],
    'Official MAAIF information page describing the MAAIF-CABI Plant Health collaboration and Plantwise Knowledge Bank use by district extension services. This is a knowledge/reference route, not a live outbreak feed. CABI/Plantwise content may have separate rights; no automated copying or farmer redistribution until permissions are confirmed.',
    false
  ),
  (
    'maaif_nfass_statistics',
    'MAAIF National Food and Agricultural Statistics System',
    'government',
    'https://www.agriculture.go.ug/statistics/',
    'website_review',
    'review_required',
    'UG',
    array['agricultural_statistics','crop_statistics','livestock_statistics','fisheries','national_data'],
    'Official MAAIF statistics landing page describing NFASS and statistical abstracts. The underlying database and downloadable datasets require dataset-specific access, attribution and reuse review. No direct API endpoint has been verified.',
    false
  ),
  (
    'naro_official_news',
    'National Agricultural Research Organisation - Official News',
    'research',
    'https://news.naro.go.ug/',
    'website_review',
    'review_required',
    'UG',
    array['agricultural_research','crop_technology','livestock_research','seed_varieties','training','opportunities'],
    'Official NARO news and research updates. The public news site is discoverable, but an official machine-readable feed and automated reuse terms have not yet been independently verified. Keep disabled until endpoint and reuse conditions are confirmed.',
    false
  ),
  (
    'fao_locust_watch',
    'FAO Desert Locust Information Service / Locust Watch',
    'development',
    'https://www.fao.org/locust-watch/en',
    'website_review',
    'review_required',
    null,
    array['desert_locust','transboundary_pests','early_warning','forecasts','east_africa','food_security'],
    'FAO describes daily global monitoring and monthly bulletins/six-week forecasts. This registry entry is a source-discovery reference only; no supported API/feed endpoint or dataset-specific reuse terms have been configured. Do not scrape or publish automatically.',
    false
  ),
  (
    'fao_empres_i_global',
    'FAO EMPRES-i Global Animal Disease Information System',
    'development',
    'https://data.apps.fao.org/static/sites/empres-i/about.html',
    'website_review',
    'review_required',
    null,
    array['animal_disease','livestock_health','transboundary_disease','disease_surveillance','east_africa'],
    'FAO describes EMPRES-i as an event-based global animal-disease information system. Public event data has reporting and non-reporting limitations; event absence is not evidence of disease absence. The public information page is not an API licence. Obtain and verify dataset access and reuse terms before integration.',
    false
  )
on conflict (source_key) do update set
  name = excluded.name,
  source_kind = excluded.source_kind,
  homepage_url = excluded.homepage_url,
  access_method = excluded.access_method,
  access_status = excluded.access_status,
  country_code = excluded.country_code,
  topic_tags = excluded.topic_tags,
  commercial_use_notes = excluded.commercial_use_notes,
  enabled = false,
  updated_at = now();
