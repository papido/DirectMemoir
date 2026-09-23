-- Authenticated balances belong to accounts, not installations. Welcome credits
-- are created once by handle_new_user (or when recovering a missing profile).
-- Keep p_local_credits for older clients, but never trust it as a balance.
CREATE OR REPLACE FUNCTION public.claim_or_sync_device_credits(
    p_device_id text,
    p_user_id uuid,
    p_local_credits int default 0
)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_profile_balance int;
BEGIN
    IF auth.uid() IS NULL OR auth.uid() <> p_user_id THEN
        RAISE EXCEPTION 'Cannot synchronize another user''s credits'
            USING ERRCODE = '42501';
    END IF;

    -- The signup trigger normally creates this row. Never overwrite an existing
    -- balance, including zero, one, or a balance larger than the welcome grant.
    INSERT INTO public.profiles (id, credits_balance)
    VALUES (p_user_id, 2)
    ON CONFLICT (id) DO NOTHING;

    -- Match deduct_film_credit's lock order: profile, then device claim.
    SELECT credits_balance INTO STRICT v_profile_balance
    FROM public.profiles WHERE id = p_user_id FOR UPDATE;

    IF p_device_id IS NOT NULL AND p_device_id <> '' THEN
        INSERT INTO public.device_welcome_claims (device_id, user_id, credits_remaining)
        VALUES (p_device_id, p_user_id, v_profile_balance)
        ON CONFLICT (device_id) DO UPDATE
        SET user_id = excluded.user_id,
            credits_remaining = excluded.credits_remaining;

        UPDATE public.profiles SET device_id = p_device_id WHERE id = p_user_id;
    END IF;

    RETURN v_profile_balance;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_or_sync_device_credits(text, uuid, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_or_sync_device_credits(text, uuid, int) TO authenticated;
