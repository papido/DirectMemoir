-- Keep transaction tombstones when accounts are deleted so retries cannot regrant.
CREATE TABLE public.revenuecat_credit_grants (
  event_id text PRIMARY KEY,
  app_id text NOT NULL,
  store text NOT NULL CHECK (store IN ('APP_STORE', 'PLAY_STORE')),
  environment text NOT NULL CHECK (environment IN ('PRODUCTION', 'SANDBOX')),
  transaction_id text NOT NULL,
  user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  product_id text NOT NULL,
  credits int NOT NULL CHECK (credits > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (app_id, store, environment, transaction_id)
);
CREATE INDEX revenuecat_credit_grants_user_idx ON public.revenuecat_credit_grants(user_id);
ALTER TABLE public.revenuecat_credit_grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.revenuecat_credit_grants FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.revenuecat_credit_grants TO authenticated;
GRANT ALL ON public.revenuecat_credit_grants TO service_role;
CREATE POLICY "Users read their purchase grants" ON public.revenuecat_credit_grants
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));

CREATE FUNCTION public.grant_revenuecat_purchase(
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
    WHEN 'directmemoir_4_credits' THEN 4
    WHEN 'directmemoir_7_credits' THEN 7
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

  -- Avoid looking up a deleted account for an already-processed transaction.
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
REVOKE ALL ON FUNCTION public.grant_revenuecat_purchase(text,text,text,text,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.grant_revenuecat_purchase(text,text,text,text,text,text,text) TO service_role;
