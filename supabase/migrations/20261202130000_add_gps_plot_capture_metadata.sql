-- Add GPS-walk capture provenance and distinguish calculated from farmer-reported area.
ALTER TABLE public.farm_plots
  ADD COLUMN IF NOT EXISTS area_source text NOT NULL DEFAULT 'unknown'
    CHECK (area_source IN ('unknown', 'gps_polygon', 'farmer_reported')),
  ADD COLUMN IF NOT EXISTS boundary_captured_at timestamptz,
  ADD COLUMN IF NOT EXISTS boundary_point_count integer
    CHECK (boundary_point_count IS NULL OR boundary_point_count >= 1),
  ADD COLUMN IF NOT EXISTS boundary_mean_accuracy_m double precision
    CHECK (boundary_mean_accuracy_m IS NULL OR boundary_mean_accuracy_m >= 0);

-- Existing plot records are preserved. GPS polygons are explicitly identified;
-- point-only plots remain without a validated polygon.
UPDATE public.farm_plots
SET area_source = CASE
  WHEN boundary_geojson IS NOT NULL AND mapping_method = 'gps_walk' THEN 'gps_polygon'
  WHEN boundary_geojson IS NULL AND area_acres IS NOT NULL THEN 'farmer_reported'
  ELSE 'unknown'
END
WHERE area_source = 'unknown';
