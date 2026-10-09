-- Welcome credits are granted only after the server has a device ID to check.
-- This also covers OAuth signups, whose initial auth.users metadata does not
-- contain the app's device ID.
ALTER TABLE public.profiles
  ALTER COLUMN credits_balance SET DEFAULT 0;

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_device text := nullif(new.raw_user_meta_data->>'device_id', '');
  v_credits int := 0;
BEGIN
  IF new.is_anonymous AND v_device IS NULL THEN
    RAISE EXCEPTION 'Guest device identifier required';
  END IF;

  -- Old local-only guests have no trustworthy server spend history.
  IF new.is_anonymous AND new.raw_user_meta_data->>'legacy_guest' = 'true' THEN
    v_credits := 0;
  ELSIF v_device IS NOT NULL THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(v_device, 0)
    );

    IF NOT EXISTS (
      SELECT 1 FROM public.device_welcome_claims WHERE device_id = v_device
    ) THEN
      v_credits := 4;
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

-- OAuth users are created without device_id in auth metadata. Grant their
-- welcome credits here, when the authenticated client first syncs its device.
-- The auth-user age check limits this path to a newly-created account, and the
-- unique device claim plus advisory lock makes concurrent signups atomic.
CREATE OR REPLACE FUNCTION public.claim_or_sync_device_credits(
  p_device_id text,
  p_user_id uuid,
  p_local_credits int DEFAULT 0
)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_profile_balance int;
  v_profile_device text;
  v_created_at timestamptz;
  v_is_anonymous boolean;
  v_device text := nullif(p_device_id, '');
BEGIN
  IF auth.uid() IS NULL OR auth.uid() <> p_user_id THEN
    RAISE EXCEPTION 'Cannot synchronize another user''s credits'
      USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.profiles (id, credits_balance)
  VALUES (p_user_id, 0)
  ON CONFLICT (id) DO NOTHING;

  SELECT p.credits_balance, p.device_id, u.created_at, u.is_anonymous
  INTO STRICT v_profile_balance, v_profile_device, v_created_at, v_is_anonymous
  FROM public.profiles AS p
  JOIN auth.users AS u ON u.id = p.id
  WHERE p.id = p_user_id
  FOR UPDATE OF p;

  IF v_device IS NOT NULL AND v_profile_device IS NULL
     AND v_profile_balance = 0
     AND NOT v_is_anonymous
     AND v_created_at >= pg_catalog.now() - interval '30 minutes' THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(v_device, 0)
    );

    IF NOT EXISTS (
      SELECT 1 FROM public.device_welcome_claims WHERE device_id = v_device
    ) THEN
      INSERT INTO public.device_welcome_claims(device_id, user_id, credits_remaining)
      VALUES (v_device, p_user_id, 4)
      ON CONFLICT (device_id) DO NOTHING;

      IF FOUND THEN
        v_profile_balance := 4;
      END IF;
    END IF;

    UPDATE public.profiles
    SET credits_balance = v_profile_balance,
        device_id = v_device
    WHERE id = p_user_id;

    RETURN v_profile_balance;
  END IF;

  -- A signup-trigger claim already exists for email accounts and guests.
  -- Existing accounts keep their account balance; syncing only associates
  -- this device with the account for future server-side credit bookkeeping.
  IF v_device IS NOT NULL THEN
    INSERT INTO public.device_welcome_claims (device_id, user_id, credits_remaining)
    VALUES (v_device, p_user_id, v_profile_balance)
    ON CONFLICT (device_id) DO UPDATE
    SET user_id = excluded.user_id,
        credits_remaining = excluded.credits_remaining;

    UPDATE public.profiles SET device_id = v_device WHERE id = p_user_id;
  END IF;

  RETURN v_profile_balance;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_or_sync_device_credits(text, uuid, int)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_or_sync_device_credits(text, uuid, int)
  TO authenticated;
