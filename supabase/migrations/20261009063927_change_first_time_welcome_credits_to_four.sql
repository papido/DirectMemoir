-- Grant 4 welcome credits to first-time registrations going forward.
-- Existing device claims and profile balances are preserved.
ALTER TABLE public.profiles
  ALTER COLUMN credits_balance SET DEFAULT 4;

ALTER TABLE public.device_welcome_claims
  ALTER COLUMN credits_remaining SET DEFAULT 4;

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_device text := nullif(new.raw_user_meta_data->>'device_id', '');
  v_credits int := 4;
BEGIN
  IF new.is_anonymous AND v_device IS NULL THEN
    RAISE EXCEPTION 'Guest device identifier required';
  END IF;

  -- Old local-only guests have no trustworthy server spend history.
  IF new.is_anonymous AND new.raw_user_meta_data->>'legacy_guest' = 'true' THEN
    v_credits := 0;
  END IF;

  IF v_device IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(v_device, 0));
    IF EXISTS (
      SELECT 1 FROM public.device_welcome_claims WHERE device_id = v_device
    ) THEN
      v_credits := 0;
    END IF;
    INSERT INTO public.device_welcome_claims(device_id, user_id, credits_remaining)
    VALUES (v_device, new.id, v_credits)
    ON CONFLICT (device_id) DO NOTHING;
  END IF;

  INSERT INTO public.profiles(id, username, avatar_url, credits_balance, device_id)
  VALUES (
    new.id,
    coalesce(nullif(new.raw_user_meta_data->>'username', ''), 'Director_' || new.id::text),
    new.raw_user_meta_data->>'avatar_url',
    v_credits,
    v_device
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN new;
END;
$$;
