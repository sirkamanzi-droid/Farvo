update public.agri_sources
set
  api_base_url = 'https://fdw.fews.net/api/marketpricefacts/',
  access_method = 'api',
  access_status = 'approved',
  enabled = true,
  commercial_use_notes = 'FEWS NET documents public API access without authentication and permits API use in software applications. Attribution to FEWS NET and the data-use policy are retained. Dataset metadata may identify third-party providers with separate restrictions; every observation remains unpublished and requires primary-provider rights review before any farmer-facing reuse.',
  topic_tags = array['market_prices','maize_prices','food_security','regional_trade','east_africa'],
  updated_at = now()
where source_key = 'fews_net';
