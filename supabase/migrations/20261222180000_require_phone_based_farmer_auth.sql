-- Phone-first farmer authentication.
-- Cooperative membership remains mandatory. Existing accounts are not rewritten.
-- New farmer accounts must be created with Supabase phone + password auth.

CREATE UNIQUE INDEX IF NOT EXISTS profiles_phone_number_unique_idx
  ON public.profiles (phone_number)
  WHERE phone_number IS NOT NULL;

CREATE OR REPLACE FUNCTION public.create_farmer_profile()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  selected_cooperative uuid;
  entered_name text;
  cooperative_name text;
  prefix_code text;
  candidate_code text;
  entered_phone text;
  selected_language text;
  selected_channel text;
  selected_contact_time time;
BEGIN
  entered_name := trim(coalesce(new.raw_user_meta_data ->> 'full_name', ''));
  IF entered_name = '' THEN
    RAISE EXCEPTION 'Full name is required';
  END IF;

  IF coalesce((new.raw_user_meta_data ->> 'privacy_consent')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'Privacy consent is required';
  END IF;

  -- Supabase Auth's phone field is authoritative. Do not accept a phone
  -- number supplied only as editable user metadata on an email-only account.
  entered_phone := nullif(trim(coalesce(new.phone, '')), '');
  IF entered_phone IS NULL THEN
    RAISE EXCEPTION 'Phone number is required';
  END IF;
  IF left(entered_phone, 1) <> '+' OR substring(entered_phone FROM 2) !~ '^[1-9][0-9]{7,14}$' THEN
    RAISE EXCEPTION 'Phone number must use international format, for example +2567XXXXXXXX';
  END IF;

  SELECT c.id, c.name INTO selected_cooperative, cooperative_name
  FROM public.cooperatives c
  WHERE c.code_hash = encode(
    extensions.digest(
      upper(trim(coalesce(new.raw_user_meta_data ->> 'cooperative_code', ''))),
      'sha256'
    ),
    'hex'
  )
  AND c.is_active = true
  LIMIT 1;

  IF selected_cooperative IS NULL THEN
    RAISE EXCEPTION 'A valid cooperative code is required';
  END IF;

  selected_language := coalesce(nullif(new.raw_user_meta_data ->> 'preferred_language', ''), 'en');
  selected_channel := coalesce(nullif(new.raw_user_meta_data ->> 'preferred_channel', ''), 'in_app');
  selected_contact_time := nullif(new.raw_user_meta_data ->> 'preferred_contact_time', '')::time;

  IF selected_language NOT IN ('en', 'lg', 'nyn', 'cgg', 'sw') THEN
    RAISE EXCEPTION 'Unsupported preferred language';
  END IF;

  IF selected_channel NOT IN ('in_app', 'whatsapp', 'none') THEN
    RAISE EXCEPTION 'Unsupported preferred contact channel';
  END IF;

  IF selected_channel = 'whatsapp' AND
     coalesce((new.raw_user_meta_data ->> 'proactive_contact_consent')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'WhatsApp contact requires consent';
  END IF;

  prefix_code := left(
    regexp_replace(upper(coalesce(cooperative_name, '')), '[^A-Z]', '', 'g'),
    3
  );
  IF length(prefix_code) < 3 THEN
    prefix_code := rpad(prefix_code, 3, 'X');
  END IF;

  LOOP
    candidate_code := prefix_code || '-' ||
      lpad((floor(random() * 900000) + 100000)::integer::text, 6, '0');
    EXIT WHEN NOT EXISTS (
      SELECT 1 FROM public.profiles WHERE farmer_code = candidate_code
    );
  END LOOP;

  INSERT INTO public.profiles (
    id,
    full_name,
    cooperative_id,
    farmer_code,
    phone_number,
    preferred_language,
    preferred_channel,
    preferred_contact_time,
    privacy_consent_at,
    proactive_contact_consent_at
  )
  VALUES (
    new.id,
    entered_name,
    selected_cooperative,
    candidate_code,
    entered_phone,
    selected_language,
    selected_channel,
    selected_contact_time,
    now(),
    CASE
      WHEN coalesce((new.raw_user_meta_data ->> 'proactive_contact_consent')::boolean, false)
      THEN now()
      ELSE NULL
    END
  );

  RETURN new;
END;
$function$;
