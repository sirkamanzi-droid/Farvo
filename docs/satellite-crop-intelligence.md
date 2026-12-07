# Satellite Crop Intelligence — V1 fast-follow foundation

## Product contract

Satellite Crop Intelligence is an invisible evidence layer for Kato. It does not add a farmer-facing map or dashboard and does not reintroduce plot boundaries, GPS walking, or polygon capture.

The first usable output is an administrative-area vegetation trend. It must never be described as a measurement of an individual farm or a specific registered crop.

## Current implementation

- administrative_satellite_observations stores shared, dated NDVI summaries keyed by verified district/sub-county ID, including raster coverage, scene cloud metadata, sample count, source and provider provenance.
- The table is protected by RLS. Farmers can read only observations attached to their own farm. Only the server service_role can write observations.
- api/_lib/farmContext.ts loads the selected farm's recent observations.
- api/_lib/satelliteCropIntelligence.ts evaluates observations conservatively.
- api/_lib/agriculturalIntelligence.ts adds a cautious signal to Kato's computed farm assessment.
- api/chat.ts instructs Kato to distinguish administrative-area vegetation trends from field observations.
- Collection runs inside the existing `watchdog-collector` Supabase Edge Function. No new Vercel API function is added.

## Boundary source

The app already consumes the Uganda Open Data / uganda-locale boundary API through its `/api/uganda-data/geo/{districts,subcounties}` rewrite. The collector uses the same GeoJSON source and matches the stable `district:` / `subcounty:` IDs already saved by farm registration. The dataset is CC BY 4.0, processed from UBOS 2024 census boundaries (districts and sub-counties) and Electoral Commission 2025 boundaries (parishes); it is not itself an official UBOS release. Attribution is recorded in observation provenance. A feature must match the exact saved ID and pass coordinate/type/complexity checks or collection is skipped.

## Trend quality rules

- Only verified administrative locations are eligible.
- The requested spatial scope must match the observation scope.
- Only NDVI values in the valid numeric range are accepted.
- An observation needs at least 60% valid pixels and at least 10 valid samples. Scene cloud cover must be 20% or lower.
- Observations older than 120 days are excluded; the newest must be within 30 days.
- A trend needs at least four observations for the same index.
- The baseline is the median of the three preceding observations.
- A decline is flagged only when the latest value is at least 0.12 lower and at least 20% below the baseline.
- A decline is a prompt for farmer field inspection, not a disease/stress diagnosis or treatment recommendation.

## Data-source and geometry gate

The provider is **Microsoft Planetary Computer**, using its public STAC API and Sentinel-2 L2A collection (`sentinel-2-l2a`). STAC metadata search is public. The collector searches scenes intersecting the exact validated administrative polygon over a rolling 180-day period, then uses the Planetary Computer TiTiler polygon-statistics endpoint to calculate NDVI from Sentinel-2 B08 (NIR) and B04 (red).

The collector does not need a Copernicus OAuth client or a Planetary Computer subscription key. Planetary Computer documents that some direct Azure Blob assets require temporary SAS signing; this implementation uses the hosted Data API for raster statistics rather than storing asset URLs or long-lived credentials. If Microsoft changes access behaviour or throttles requests, collection records a provider error and safely skips the affected unit.

### Quality and interpretation safeguards

- Only scenes with a reported `eo:cloud_cover` value of 20% or lower are considered.
- The collector evaluates up to 16 recent acquisition-date groups first. It applies the 12-day spacing only after a date passes the coverage and sample-quality checks, so a partial or cloudy newest scene cannot suppress a nearby usable scene. Every unique intersecting MGRS tile for each evaluated date is included, up to the per-date safety cap; at most eight accepted dates are stored.
- Planetary Computer's hosted Data API GeoJSON statistics endpoint receives the administrative geometry as a root-level GeoJSON FeatureCollection and returns NDVI mean, per-tile polygon coverage percentage, valid sample count and standard deviation. The collector follows the live endpoint's request validation, not stale examples from older deployments.
- Planetary Computer Sentinel-2 COGs created since April 2026 may omit the source nodata tag. The collector explicitly treats raw B04/B08 value 0 as source no-data while preserving a computed NDVI value of 0.
- All selected Sentinel-2 MGRS tiles for an acquisition date are combined into one sample-count-weighted administrative-area observation. Duplicate tile records are removed.
- A date is stored only when the combined tiles cover at least 60% of the administrative polygon and contain at least 10 valid samples. Partial-tile observations are rejected rather than treated as whole-sub-county measurements.
- Statistics are capped at a 1024-pixel maximum dimension. The native Sentinel-2 bands are 10m, but the administrative-area summary's effective sampling resolution varies with polygon size and is not represented as 10m in the database.
- Scene-level cloud cover is not a per-pixel cloud mask. Provider metadata explicitly records that no per-pixel SCL cloud/shadow mask is applied.
- The provider's `valid_percent` describes how much of the rectangular output window is occupied by the polygon; it is not polygon coverage. The collector estimates expected polygon pixels from the boundary area and output pixel scale, then calculates coverage as valid pixels divided by expected polygon pixels.
- A date group with less than 60% estimated polygon coverage, missing statistics, invalid NDVI, or fewer than 10 samples is not stored.
- The source item ID, provider, expression, scene cloud percentage and boundary attribution are stored with each observation.
- The provider's public APIs may change or throttle requests; failures are logged per administrative unit and do not create synthetic observations.

**Production collection is not yet confirmed.** The collector code has been switched to Planetary Computer, but a successful live run and genuine observation rows still need verification. Until then, Kato must say satellite evidence is unavailable or insufficient. No sample or synthetic data should be inserted into production.
