-- Existing cooperative farmers must review and explicitly confirm their current identity.
-- New registrations are confirmed by default; this migration marks pre-existing profiles for review.

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS identity_version integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS identity_confirmed_at timestamptz DEFAULT now();

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_identity_version_check;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_identity_version_check CHECK (identity_version >= 1);

UPDATE public.profiles
SET identity_confirmed_at = NULL;

CREATE OR REPLACE FUNCTION private.get_my_farmer_identity()
RETURNS TABLE (
  full_name text,
  cooperative_name text,
  farmer_code text,
  phone_number text,
  preferred_language text,
  preferred_channel text,
  preferred_contact_time text,
  decision_style text,
  proactive_contact_consent boolean,
  identity_version integer,
  identity_confirmed_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT
    p.full_name,
    c.name,
    p.farmer_code,
    p.phone_number,
    p.preferred_language,
    p.preferred_channel,
    p.preferred_contact_time::text,
    p.decision_style,
    (p.proactive_contact_consent_at IS NOT NULL),
    p.identity_version,
    p.identity_confirmed_at
  FROM public.profiles p
  JOIN public.cooperatives c ON c.id = p.cooperative_id
  WHERE p.id = (SELECT auth.uid())
  LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION private.confirm_my_farmer_identity(
  p_full_name text,
  p_phone_number text,
  p_preferred_language text,
  p_preferred_channel text,
  p_preferred_contact_time time,
  p_decision_style text,
  p_proactive_contact_consent boolean
)
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  current_user_id uuid := (SELECT auth.uid());
  confirmed_at timestamptz := now();
  clean_name text := nullif(trim(coalesce(p_full_name, '')), '');
  clean_phone text := nullif(trim(coalesce(p_phone_number, '')), '');
BEGIN
  IF current_user_id IS NULL THEN
    RAISE EXCEPTION 'You must be signed in to confirm your farmer identity';
  END IF;
  IF clean_name IS NULL OR char_length(clean_name) > 120 THEN
    RAISE EXCEPTION 'A valid full name is required';
  END IF;
  IF clean_phone IS NOT NULL AND clean_phone !~ '^\+[1-9][0-9]{7,14}$' THEN
    RAISE EXCEPTION 'Phone number must use international format, for example +2567XXXXXXXX';
  END IF;
  IF p_preferred_language NOT IN ('en', 'lg', 'nyn', 'cgg', 'sw', 'ach', 'teo', 'other') THEN
    RAISE EXCEPTION 'Unsupported preferred language';
  END IF;
  IF p_preferred_channel NOT IN ('in_app', 'whatsapp', 'none') THEN
    RAISE EXCEPTION 'Unsupported preferred contact channel';
  END IF;
  IF p_decision_style NOT IN ('alone', 'with_someone', 'unknown') THEN
    RAISE EXCEPTION 'Unsupported decision style';
  END IF;
  IF p_preferred_channel = 'whatsapp' AND (
    clean_phone IS NULL OR coalesce(p_proactive_contact_consent, false) IS NOT TRUE
  ) THEN
    RAISE EXCEPTION 'WhatsApp updates need a phone number and your permission';
  END IF;

  UPDATE public.profiles
  SET
    full_name = clean_name,
    phone_number = clean_phone,
    preferred_language = p_preferred_language,
    preferred_channel = p_preferred_channel,
    preferred_contact_time = p_preferred_contact_time,
    decision_style = p_decision_style,
    privacy_consent_at = confirmed_at,
    proactive_contact_consent_at = CASE
      WHEN coalesce(p_proactive_contact_consent, false) THEN confirmed_at
      ELSE NULL
    END,
    identity_version = identity_version + 1,
    identity_confirmed_at = confirmed_at
  WHERE id = current_user_id
    AND cooperative_id IS NOT NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Your cooperative farmer account could not be found';
  END IF;

  RETURN confirmed_at;
END;
$function$;

REVOKE ALL ON FUNCTION private.get_my_farmer_identity() FROM PUBLIC;
REVOKE ALL ON FUNCTION private.confirm_my_farmer_identity(text, text, text, text, time, text, boolean) FROM PUBLIC;
GRANT USAGE ON SCHEMA private TO authenticated;
GRANT EXECUTE ON FUNCTION private.get_my_farmer_identity() TO authenticated;
GRANT EXECUTE ON FUNCTION private.confirm_my_farmer_identity(text, text, text, text, time, text, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_my_farmer_identity()
RETURNS TABLE (
  full_name text,
  cooperative_name text,
  farmer_code text,
  phone_number text,
  preferred_language text,
  preferred_channel text,
  preferred_contact_time text,
  decision_style text,
  proactive_contact_consent boolean,
  identity_version integer,
  identity_confirmed_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO ''
AS $function$
  SELECT * FROM private.get_my_farmer_identity();
$function$;

CREATE OR REPLACE FUNCTION public.confirm_my_farmer_identity(
  p_full_name text,
  p_phone_number text,
  p_preferred_language text,
  p_preferred_channel text,
  p_preferred_contact_time time,
  p_decision_style text,
  p_proactive_contact_consent boolean
)
RETURNS timestamptz
LANGUAGE sql
SECURITY INVOKER
SET search_path TO ''
AS $function$
  SELECT private.confirm_my_farmer_identity(
    p_full_name,
    p_phone_number,
    p_preferred_language,
    p_preferred_channel,
    p_preferred_contact_time,
    p_decision_style,
    p_proactive_contact_consent
  );
$function$;

REVOKE ALL ON FUNCTION public.get_my_farmer_identity() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.confirm_my_farmer_identity(text, text, text, text, time, text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_my_farmer_identity() TO authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_my_farmer_identity(text, text, text, text, time, text, boolean) TO authenticated;
