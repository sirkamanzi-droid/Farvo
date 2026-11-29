-- Store whether a crop's planting date is historical or planned.
ALTER TABLE public.farm_crops
  ADD COLUMN IF NOT EXISTS planting_date_type text NOT NULL DEFAULT 'actual'
  CHECK (planting_date_type IN ('actual', 'planned'));

COMMENT ON COLUMN public.farm_crops.planting_date_type IS
  'Whether planting_date records a planting that already happened or a planned planting date.';
