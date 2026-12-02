-- Spatially validate saved plot polygons and retain provider observations per plot.
CREATE EXTENSION IF NOT EXISTS postgis WITH SCHEMA extensions;

ALTER TABLE public.farm_plots
  ADD COLUMN IF NOT EXISTS boundary_geom extensions.geometry(Polygon, 4326),
  ADD COLUMN IF NOT EXISTS boundary_validation_status text NOT NULL DEFAULT 'unverified'
    CHECK (boundary_validation_status IN ('unverified','valid','needs_review'));

CREATE OR REPLACE FUNCTION public.sync_farm_plot_spatial_data()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_area_m2 double precision;
  v_centroid extensions.geometry;
BEGIN
  IF NEW.boundary_geojson IS NULL THEN
    NEW.boundary_geom := NULL;
    NEW.boundary_validation_status := 'unverified';
    RETURN NEW;
  END IF;

  IF NEW.boundary_geojson->>'type' <> 'Polygon'
     OR jsonb_typeof(NEW.boundary_geojson->'coordinates') <> 'array'
     OR jsonb_array_length(NEW.boundary_geojson->'coordinates') <> 1 THEN
    RAISE EXCEPTION 'Plot boundary must be a single-ring Polygon';
  END IF;

  NEW.boundary_geom := extensions.ST_SetSRID(
    extensions.ST_GeomFromGeoJSON(NEW.boundary_geojson::text), 4326
  )::extensions.geometry(Polygon, 4326);

  IF NOT extensions.ST_IsValid(NEW.boundary_geom) THEN
    -- Preserve legacy invalid polygons during backfill, but never accept a newly
    -- submitted invalid boundary. Farmers can open the editor and redraw it.
    IF TG_OP = 'UPDATE' AND NEW.boundary_geojson IS NOT DISTINCT FROM OLD.boundary_geojson THEN
      NEW.boundary_geom := NULL;
      NEW.boundary_validation_status := 'needs_review';
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Plot boundary is not a valid polygon: %',
      extensions.ST_IsValidReason(NEW.boundary_geom);
  END IF;

  v_area_m2 := extensions.ST_Area(NEW.boundary_geom::extensions.geography);
  IF v_area_m2 <= 0 OR v_area_m2 > 100000000 THEN
    RAISE EXCEPTION 'Plot boundary area is outside the supported range';
  END IF;

  v_centroid := extensions.ST_Centroid(NEW.boundary_geom::extensions.geography)::extensions.geometry;
  NEW.area_hectares := v_area_m2 / 10000.0;
  NEW.area_acres := v_area_m2 / 4046.8564224;
  NEW.centroid_latitude := extensions.ST_Y(v_centroid);
  NEW.centroid_longitude := extensions.ST_X(v_centroid);
  NEW.boundary_status := 'mapped';
  NEW.boundary_validation_status := 'valid';
  IF NEW.mapping_method = 'point' THEN NEW.mapping_method := 'manual_draw'; END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS farm_plots_sync_spatial_data ON public.farm_plots;
CREATE TRIGGER farm_plots_sync_spatial_data
BEFORE INSERT OR UPDATE OF boundary_geojson ON public.farm_plots
FOR EACH ROW EXECUTE FUNCTION public.sync_farm_plot_spatial_data();

CREATE INDEX IF NOT EXISTS farm_plots_boundary_geom_gix
  ON public.farm_plots USING GIST (boundary_geom);

CREATE TABLE IF NOT EXISTS public.plot_satellite_observations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plot_id uuid NOT NULL REFERENCES public.farm_plots(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  observation_start date NOT NULL,
  observation_end date NOT NULL,
  mean_ndvi real CHECK (mean_ndvi IS NULL OR mean_ndvi BETWEEN -1 AND 1),
  standard_deviation real CHECK (standard_deviation IS NULL OR standard_deviation >= 0),
  sample_count integer CHECK (sample_count IS NULL OR sample_count >= 0),
  no_data_count integer CHECK (no_data_count IS NULL OR no_data_count >= 0),
  valid_pixel_percent numeric(5,2) CHECK (valid_pixel_percent IS NULL OR valid_pixel_percent BETWEEN 0 AND 100),
  spatial_resolution_m integer NOT NULL DEFAULT 10 CHECK (spatial_resolution_m = 10),
  cloud_filter_percent integer NOT NULL DEFAULT 40 CHECK (cloud_filter_percent BETWEEN 0 AND 100),
  source text NOT NULL DEFAULT 'Copernicus Sentinel-2 L2A',
  provider_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (plot_id, observation_start, observation_end)
);

CREATE INDEX IF NOT EXISTS plot_satellite_observations_plot_date_idx
  ON public.plot_satellite_observations (plot_id, observation_end DESC);

ALTER TABLE public.plot_satellite_observations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Farmers read own plot satellite observations" ON public.plot_satellite_observations;
CREATE POLICY "Farmers read own plot satellite observations"
  ON public.plot_satellite_observations FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) AND EXISTS (
    SELECT 1 FROM public.farm_plots p WHERE p.id = plot_id AND p.user_id = (SELECT auth.uid())
  ));
DROP POLICY IF EXISTS "Farmers insert own plot satellite observations" ON public.plot_satellite_observations;
CREATE POLICY "Farmers insert own plot satellite observations"
  ON public.plot_satellite_observations FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()) AND EXISTS (
    SELECT 1 FROM public.farm_plots p WHERE p.id = plot_id AND p.user_id = (SELECT auth.uid())
  ));
DROP POLICY IF EXISTS "Farmers update own plot satellite observations" ON public.plot_satellite_observations;
CREATE POLICY "Farmers update own plot satellite observations"
  ON public.plot_satellite_observations FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid()) AND EXISTS (
    SELECT 1 FROM public.farm_plots p WHERE p.id = plot_id AND p.user_id = (SELECT auth.uid())
  ))
  WITH CHECK (user_id = (SELECT auth.uid()) AND EXISTS (
    SELECT 1 FROM public.farm_plots p WHERE p.id = plot_id AND p.user_id = (SELECT auth.uid())
  ));
REVOKE ALL ON TABLE public.plot_satellite_observations FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.plot_satellite_observations TO authenticated;

CREATE TABLE IF NOT EXISTS public.plot_satellite_cache (
  plot_id uuid PRIMARY KEY REFERENCES public.farm_plots(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  provider text NOT NULL DEFAULT 'Copernicus Sentinel-2 L2A',
  checked_at timestamptz NOT NULL,
  period_from timestamptz NOT NULL,
  period_to timestamptz NOT NULL,
  response jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.plot_satellite_cache ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Farmers read own plot satellite cache" ON public.plot_satellite_cache;
CREATE POLICY "Farmers read own plot satellite cache"
  ON public.plot_satellite_cache FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) AND EXISTS (
    SELECT 1 FROM public.farm_plots p WHERE p.id = plot_id AND p.user_id = (SELECT auth.uid())
  ));
DROP POLICY IF EXISTS "Farmers insert own plot satellite cache" ON public.plot_satellite_cache;
CREATE POLICY "Farmers insert own plot satellite cache"
  ON public.plot_satellite_cache FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()) AND EXISTS (
    SELECT 1 FROM public.farm_plots p WHERE p.id = plot_id AND p.user_id = (SELECT auth.uid())
  ));
DROP POLICY IF EXISTS "Farmers update own plot satellite cache" ON public.plot_satellite_cache;
CREATE POLICY "Farmers update own plot satellite cache"
  ON public.plot_satellite_cache FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid()) AND EXISTS (
    SELECT 1 FROM public.farm_plots p WHERE p.id = plot_id AND p.user_id = (SELECT auth.uid())
  ))
  WITH CHECK (user_id = (SELECT auth.uid()) AND EXISTS (
    SELECT 1 FROM public.farm_plots p WHERE p.id = plot_id AND p.user_id = (SELECT auth.uid())
  ));
REVOKE ALL ON TABLE public.plot_satellite_cache FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.plot_satellite_cache TO authenticated;

-- Backfill the spatial column for any boundaries created before this migration.
UPDATE public.farm_plots
SET boundary_geojson = boundary_geojson
WHERE boundary_geojson IS NOT NULL;
