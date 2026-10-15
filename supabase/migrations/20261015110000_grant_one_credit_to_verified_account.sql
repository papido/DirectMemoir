-- Each permanent account with a confirmed email can claim one trial credit.
-- The private ledger makes the grant durable and safe under concurrent requests.
CREATE TABLE moderation_private.verified_account_trial_claims (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  granted_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE moderation_private.verified_account_trial_claims ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON moderation_private.verified_account_trial_claims FROM PUBLIC, anon, authenticated;

CREATE FUNCTION moderation_private.claim_verified_account_trial()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_claimed uuid;
  v_balance integer;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Sign in to claim your trial credit' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM auth.users
    WHERE id = v_user
      AND email_confirmed_at IS NOT NULL
      AND NOT coalesce(is_anonymous, false)
  ) THEN
    RETURN jsonb_build_object('granted', false, 'reason', 'email_not_verified');
  END IF;

  INSERT INTO moderation_private.verified_account_trial_claims(user_id)
  VALUES (v_user)
  ON CONFLICT (user_id) DO NOTHING
  RETURNING user_id INTO v_claimed;

  IF v_claimed IS NOT NULL THEN
    UPDATE public.profiles
    SET credits_balance = credits_balance + 1
    WHERE id = v_user
    RETURNING credits_balance INTO v_balance;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Account profile is not ready';
    END IF;
  ELSE
    SELECT credits_balance INTO v_balance
    FROM public.profiles
    WHERE id = v_user;
  END IF;

  RETURN jsonb_build_object(
    'granted', v_claimed IS NOT NULL,
    'credits_balance', v_balance
  );
END;
$$;

CREATE FUNCTION public.claim_verified_account_trial()
RETURNS jsonb
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT moderation_private.claim_verified_account_trial();
$$;

REVOKE ALL ON FUNCTION moderation_private.claim_verified_account_trial() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION moderation_private.claim_verified_account_trial() TO authenticated;
REVOKE ALL ON FUNCTION public.claim_verified_account_trial() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_verified_account_trial() TO authenticated;
