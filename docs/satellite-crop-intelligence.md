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

The production provider is **NASA LP DAAC AppEEARS**, using the HLS vegetation-index products for Landsat 8/9 and Sentinel-2. Product IDs and layer names are resolved from NASA's live AppEEARS catalogue rather than hard-coded. The collector requests the NDVI layer for the exact verified administrative polygon and receives GeoTIFF rasters.

### Raster processing

- Each GeoTIFF's declared EPSG CRS and geotransform are read from the raster itself. Uganda's WGS84 UTM zones are explicitly registered for coordinate transformation.
- The verified district/sub-county boundary is transformed into the raster CRS. Only pixel centres inside the administrative polygon contribute to the summary; no bounding-box average is used.
- AppEEARS bundle files are streamed from their signed HTTPS asset URLs using raster range reads. Processing is resumable in small batches so a large 90-day task does not exceed the Edge Function compute budget.
- Adjacent UTM tile contributions from the same acquisition date are combined by valid-pixel count. Duplicate observations are upserted by administrative unit, date, and index.
- HLS-VI fill/no-data pixels, including cloud/shadow-masked pixels, are excluded. Only finite NDVI values in [-1, 1] are accepted.
- An observation is saved only when at least 60% of the estimated administrative polygon is represented by valid 30m pixels and at least 10 valid pixels are present.
- The HLS-VI product does not provide a separate scene-cloud percentage in the returned NDVI raster. `cloud_percent` remains null; Kato must say that cloud percentage is not separately reported and that the HLS quality mask excludes invalid/cloud-affected pixels. It must never invent a zero cloud percentage.
- The source product version, AppEEARS task ID, acquisition tile files, pixel count, polygon coverage, boundary attribution, and processing method are stored in observation provenance.
- Task processing is limited to four rasters per invocation and resumes from the next batch. The collector retains the existing 60% coverage threshold rather than relaxing quality rules to force a result.

### Quality and interpretation safeguards

- Only verified administrative locations are eligible, and the exact saved administrative ID must match the validated Uganda boundary feature.
- Observations older than 120 days are excluded from storage. The newest observation must be within 30 days to support a current trend.
- A current trend needs at least four quality-approved observations for the same vegetation index. The baseline is the median of the three preceding observations.
- A decline is flagged only when the latest value is at least 0.12 lower and at least 20% below the baseline.
- An administrative-area signal is never a field-level measurement, crop identification, disease diagnosis, yield estimate, or proof of the cause of vegetation change.
- When there are fewer than four observations or the newest is older than 30 days, Kato may share the latest approved observation as historical context only when relevant, clearly naming its date and age and stating that it is not current.
- Failed downloads, invalid CRS/geotransforms, low coverage, fill-only rasters, or incomplete tasks are logged and never create synthetic observations.

**Production verification:** real NASA AppEEARS tasks have completed and quality-approved NDVI observations have been saved for Kayonza and Kyahenda. The collector's live processing and database writes have been verified. Farmer-facing Kato retrieval and device-level display still require a signed-in production test.
