insert into public.agri_sources
  (source_key, name, source_kind, homepage_url, api_base_url, access_method, access_status, country_code, topic_tags, commercial_use_notes, enabled)
values
  (
    'uganda_dms_cap',
    'Uganda Department of Meteorological Services',
    'climate',
    'https://wids.mwe.go.ug/',
    'https://wids.mwe.go.ug/api/v1/cap/all',
    'api',
    'approved',
    'UG',
    array['official_weather_alerts','early_warning','heavy_rain','storms','flooding','district_alerts'],
    'Public unauthenticated Common Alerting Protocol alert endpoint documented by Uganda DMS. Store alert metadata and short summaries with attribution; retain official CAP links; do not treat broad area names as exact farm locations. All alerts remain unpublished until administrator review.',
    true
  )
on conflict (source_key) do update set
  name = excluded.name,
  homepage_url = excluded.homepage_url,
  api_base_url = excluded.api_base_url,
  access_method = excluded.access_method,
  access_status = excluded.access_status,
  country_code = excluded.country_code,
  topic_tags = excluded.topic_tags,
  commercial_use_notes = excluded.commercial_use_notes,
  enabled = excluded.enabled,
  updated_at = now();
