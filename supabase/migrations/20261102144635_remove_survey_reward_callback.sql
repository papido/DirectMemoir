-- Retain historical offer events and balances while retiring provider grants.
DROP FUNCTION IF EXISTS public.free_reward_offer_callback(text, text, uuid, bigint, boolean);
