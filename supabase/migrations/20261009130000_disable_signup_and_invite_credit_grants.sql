-- New accounts, including guests and OAuth accounts, start with no credits.
-- Existing account balances are not modified.
ALTER TABLE public.profiles
  ALTER COLUMN credits_balance SET DEFAULT 0;

ALTER TABLE public.device_welcome_claims
  ALTER COLUMN credits_remaining SET DEFAULT 0;

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_device text := nullif(new.raw_user_meta_data->>'device_id', '');
BEGIN
  IF new.is_anonymous AND v_device IS NULL THEN
    RAISE EXCEPTION 'Guest device identifier required';
  END IF;

  IF v_device IS NOT NULL THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(v_device, 0)
    );

    INSERT INTO public.device_welcome_claims(device_id, user_id, credits_remaining)
    VALUES (v_device, new.id, 0)
    ON CONFLICT (device_id) DO NOTHING;
  END IF;

  INSERT INTO public.profiles(id, username, avatar_url, credits_balance, device_id)
  VALUES (
    new.id,
    coalesce(nullif(new.raw_user_meta_data->>'username', ''), 'Director_' || new.id::text),
    new.raw_user_meta_data->>'avatar_url',
    0,
    v_device
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN new;
END;
$$;

-- Device synchronization records the device but never grants or restores
-- credits. The balance always comes from the account's server-side profile.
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
  v_device text := nullif(p_device_id, '');
BEGIN
  IF auth.uid() IS NULL OR auth.uid() <> p_user_id THEN
    RAISE EXCEPTION 'Cannot synchronize another user''s credits'
      USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.profiles (id, credits_balance)
  VALUES (p_user_id, 0)
  ON CONFLICT (id) DO NOTHING;

  SELECT credits_balance INTO STRICT v_profile_balance
  FROM public.profiles
  WHERE id = p_user_id
  FOR UPDATE;

  IF v_device IS NOT NULL THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(v_device, 0)
    );

    INSERT INTO public.device_welcome_claims(device_id, user_id, credits_remaining)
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

-- Keep the invite path non-rewarding even for databases with partial history.
DROP FUNCTION IF EXISTS public.claim_referral_reward(uuid, uuid, uuid, integer);
DROP TABLE IF EXISTS public.referral_rewards;
