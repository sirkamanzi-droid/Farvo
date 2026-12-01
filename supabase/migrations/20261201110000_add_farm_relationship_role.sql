-- Store the farmer's relationship to each farm so Omulimi and Kato can
-- distinguish ownership, management and day-to-day farm work.
ALTER TABLE public.farms
  ADD COLUMN IF NOT EXISTS farmer_role text NOT NULL DEFAULT 'unknown';

ALTER TABLE public.farms
  DROP CONSTRAINT IF EXISTS farms_farmer_role_check;

ALTER TABLE public.farms
  ADD CONSTRAINT farms_farmer_role_check
  CHECK (farmer_role IN (
    'owner',
    'manager',
    'tenant',
    'worker',
    'family_member',
    'shared',
    'other',
    'unknown'
  ));
