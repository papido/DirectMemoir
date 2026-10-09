-- Remove the invite credit incentive and its database grant path.
DROP FUNCTION IF EXISTS public.claim_referral_reward(uuid, uuid, uuid, integer);
DROP TABLE IF EXISTS public.referral_rewards;
