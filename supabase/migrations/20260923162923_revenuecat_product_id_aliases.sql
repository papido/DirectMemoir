-- RevenueCat's configured App Store products use these product IDs. Keep the
-- previous IDs accepted for already configured catalog entries and retries.
CREATE OR REPLACE FUNCTION public.grant_revenuecat_purchase(
  p_event_id text, p_app_id text, p_store text, p_environment text,
  p_transaction_id text, p_customer_id text, p_product_id text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_user_id uuid;
  v_credits int;
  v_balance int;
  v_inserted text;
BEGIN
  v_credits := CASE p_product_id
    WHEN '4cred' THEN 4
    WHEN 'directmemoir_4_credits' THEN 4
    WHEN '7cred' THEN 7
    WHEN 'directmemoir_7_credits' THEN 7
    WHEN '16cred' THEN 16
    WHEN 'directmemoir_16_credits' THEN 16
    WHEN 'cinerelay_1_film' THEN 4
    WHEN 'cinerelay_5_films' THEN 16
    WHEN 'cinerelay_15_films' THEN 50
    ELSE NULL END;
  IF v_credits IS NULL THEN RAISE EXCEPTION 'Unknown credit product'; END IF;
  IF coalesce(p_event_id, '') = '' OR coalesce(p_app_id, '') = ''
     OR coalesce(p_transaction_id, '') = '' THEN
    RAISE EXCEPTION 'Missing purchase identifiers';
  END IF;

  IF EXISTS (SELECT 1 FROM public.revenuecat_credit_grants
    WHERE event_id = p_event_id OR (app_id = p_app_id AND store = p_store
      AND environment = p_environment AND transaction_id = p_transaction_id)) THEN
    RETURN jsonb_build_object('granted', false, 'duplicate', true);
  END IF;

  SELECT id INTO STRICT v_user_id FROM public.profiles
    WHERE id::text = p_customer_id OR rc_customer_id = p_customer_id FOR UPDATE;
  INSERT INTO public.revenuecat_credit_grants
    (event_id, app_id, store, environment, transaction_id, user_id, product_id, credits)
  VALUES (p_event_id, p_app_id, p_store, p_environment, p_transaction_id, v_user_id, p_product_id, v_credits)
  ON CONFLICT DO NOTHING RETURNING event_id INTO v_inserted;
  IF v_inserted IS NULL THEN
    RETURN jsonb_build_object('granted', false, 'duplicate', true);
  END IF;
  UPDATE public.profiles SET credits_balance = credits_balance + v_credits
    WHERE id = v_user_id RETURNING credits_balance INTO v_balance;
  RETURN jsonb_build_object('granted', true, 'credits', v_credits, 'balance', v_balance);
END;
$$;
