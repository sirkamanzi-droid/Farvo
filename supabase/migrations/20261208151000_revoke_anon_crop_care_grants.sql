-- Crop-care tables are protected by authenticated owner-scoped RLS policies.
-- Anonymous clients do not need table-level privileges at all.
revoke all privileges on table
  public.crop_care_checkins,
  public.crop_care_plans,
  public.crop_care_push_subscriptions,
  public.crop_care_reminder_preferences,
  public.crop_care_tasks
from public, anon;
