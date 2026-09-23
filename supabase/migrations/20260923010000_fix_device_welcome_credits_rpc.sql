-- ==============================================================================
-- Migration: Fix claim_or_sync_device_credits logic for 2 welcome credits
-- Ensures new devices always properly claim and receive 2 initial credits
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.claim_or_sync_device_credits(
    p_device_id text,
    p_user_id uuid,
    p_local_credits int default 2
)
RETURNS int AS $$
DECLARE
    v_existing_claim public.device_welcome_claims%ROWTYPE;
    v_profile_balance int;
    v_final_credits int;
BEGIN
    IF p_device_id IS NULL OR p_device_id = '' THEN
        SELECT credits_balance INTO v_final_credits FROM public.profiles WHERE id = p_user_id;
        RETURN coalesce(v_final_credits, 2);
    END IF;

    -- Check existing device claim
    SELECT * INTO v_existing_claim FROM public.device_welcome_claims WHERE device_id = p_device_id FOR UPDATE;
    
    -- Check user profile balance
    SELECT credits_balance INTO v_profile_balance FROM public.profiles WHERE id = p_user_id FOR UPDATE;

    IF v_existing_claim.device_id IS NULL THEN
        -- First time this device is registered -> Grant 2 free welcome credits!
        v_final_credits := greatest(0, least(coalesce(p_local_credits, 2), 2));
        
        INSERT INTO public.device_welcome_claims (device_id, user_id, credits_remaining)
        VALUES (p_device_id, p_user_id, v_final_credits)
        ON CONFLICT (device_id) DO UPDATE
        SET credits_remaining = excluded.credits_remaining;

        UPDATE public.profiles
        SET credits_balance = v_final_credits,
            device_id = p_device_id
        WHERE id = p_user_id;

        RETURN v_final_credits;
    ELSE
        -- Device has already claimed before:
        -- If user purchased credits (> 2), preserve their purchased balance.
        IF coalesce(v_profile_balance, 0) > 2 THEN
            v_final_credits := v_profile_balance;
        ELSE
            v_final_credits := greatest(0, least(coalesce(p_local_credits, 2), v_existing_claim.credits_remaining));
        END IF;

        UPDATE public.device_welcome_claims
        SET user_id = p_user_id,
            credits_remaining = least(v_existing_claim.credits_remaining, v_final_credits)
        WHERE device_id = p_device_id;

        UPDATE public.profiles
        SET credits_balance = v_final_credits,
            device_id = p_device_id
        WHERE id = p_user_id;

        RETURN v_final_credits;
    END IF;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
