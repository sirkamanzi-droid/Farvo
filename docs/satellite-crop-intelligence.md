# Satellite Crop Intelligence — V1 fast-follow foundation

## Product contract

Satellite Crop Intelligence is an invisible evidence layer for Kato. It does not add a farmer-facing map or dashboard and does not reintroduce plot boundaries, GPS walking, or polygon capture.

The first usable output is an administrative-area vegetation trend. It must never be described as a measurement of an individual farm or a specific registered crop.

## Current implementation

- farm_satellite_observations stores dated NDVI/EVI summaries, valid-pixel coverage, sample count, spatial scope, resolution, source and provider metadata.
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
- Only NDVI or EVI values in the valid numeric range are accepted.
- An observation needs at least 60% valid pixels and at least 10 samples.
- Observations older than 120 days are excluded; the newest must be within 30 days.
- A trend needs at least four observations for the same index.
- The baseline is the median of the three preceding observations.
- A decline is flagged only when the latest value is at least 0.12 lower and at least 20% below the baseline.
- A decline is a prompt for farmer field inspection, not a disease/stress diagnosis or treatment recommendation.

## Data-source and geometry gate

The intended provider is Copernicus Data Space Ecosystem Sentinel Hub Statistical API using Sentinel-2 L2A. It requires a server-side OAuth client ID and secret. Credentials must never be stored in browser variables or committed to Git.

**Collection is not enabled yet.** The current farm identity model intentionally stores a selected administrative area and reference coordinates, not plot boundaries. The database does not currently contain authoritative sub-county/district polygon geometries. A centroid or arbitrary buffer is not a defensible substitute for an administrative polygon and must not be used to claim a sub-county average.

Before enabling collection:
1. Obtain an appropriately licensed/attributed Uganda administrative boundary dataset with stable IDs matching district_unit_id and subcounty_unit_id.
2. Validate topology, CRS (EPSG:4326), administrative names/IDs, and geometry coverage.
3. Use the exact administrative polygon as the Statistical API area of interest.
4. Configure CDSE OAuth credentials as server-only secrets.
5. Add bounded collection, cloud masking, provider error handling, deduplication, provenance, and scheduled refresh in the existing watchdog collector (not a new Vercel function).
6. Validate sample coverage and dates before storing observations.
7. Run real farmer tests before presenting any satellite insight.

Until those gates are complete, Kato must say satellite evidence is unavailable or insufficient. No sample or synthetic data should be inserted into production.
