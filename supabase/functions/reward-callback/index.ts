import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0';
import { creditUnitsToUsdMicros, gatewayIP, hash, secretMatches, usdMicros } from '../_shared/free-rewards.ts';

const reply = (status: number, body: string) => new Response(body, { status, headers: { 'Cache-Control': 'no-store' } });
Deno.serve(async req => {
  if (req.method !== 'GET') return reply(405, '0');
  const q = new URL(req.url).searchParams;
  const provider = q.get('provider');
  if (!['max','cpx','torox','levelplay'].includes(provider || '')) return reply(400, '0');
  const prefix = provider!.toUpperCase();
  if (!secretMatches(q.get('key'), Deno.env.get(`${prefix}_CALLBACK_SECRET`))) return reply(401, '0');
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const user = q.get('user_id'), event = q.get('event_id') || q.get(provider === 'cpx' ? 'trans_id' : 'id');
  if (!user || !/^[a-f\d-]{36}$/i.test(user) || !event || event.length > 200) return reply(400, '0');
  try {
    if (provider === 'levelplay') {
      const privateKey = Deno.env.get('LEVELPLAY_PRIVATE_KEY');
      const timestamp = q.get('timestamp') || q.get('Timestamp');
      const rewards = q.get('rewards');
      if (!privateKey || !timestamp || !/^\d{12}$/.test(timestamp) || rewards !== '1' ||
        !/^[a-z\d]{1,200}$/i.test(event) ||
        !secretMatches(q.get('signature'), hash('md5', `${timestamp}${event}${user}${rewards}${privateKey}`))) return reply(401, '0');
      const appKey = q.get('app_key');
      const apps = [Deno.env.get('LEVELPLAY_APP_KEY_IOS'), Deno.env.get('LEVELPLAY_APP_KEY_ANDROID')].filter(Boolean);
      const placement = Deno.env.get('LEVELPLAY_REWARDED_PLACEMENT') || 'EarnCredit';
      // The SDK supplies this per-impression identifier automatically. Its
      // alphanumeric format is required by LevelPlay's Dynamic User ID API.
      const dynamicId = q.get('dynamicUserId');
      if (!appKey || !apps.includes(appKey) || q.get('placement_name') !== placement ||
        !dynamicId || !/^[a-f\d]{32}$/i.test(dynamicId)) return reply(400, '0');
      const attempt = dynamicId.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
      const { error } = await db.rpc('levelplay_reward_action', { p_user_id: user, p_action: 'verify',
        p_attempt_id: attempt, p_app_key: appKey, p_placement: placement, p_event_id: event,
        p_ad_network: q.get('ad_network'), p_auction_id: q.get('auction_id') });
      if (error) throw error;
      // Honor existing reservations even when new ad starts are paused.
      return reply(200, `${event}:OK`);
    }
    if (provider === 'max') {
      const eventKey = Deno.env.get('MAX_EVENT_KEY');
      if (!eventKey || !secretMatches(q.get('token'), hash('sha1', event + eventKey))) return reply(401, '0');
      const units = [Deno.env.get('MAX_REWARDED_AD_UNIT_IOS'), Deno.env.get('MAX_REWARDED_AD_UNIT_ANDROID')].filter(Boolean);
      const attempt = q.get('custom_data');
      if (!units.includes(q.get('ad_unit_id')!) || !attempt || !/^[a-f\d-]{36}$/i.test(attempt)) return reply(400, '0');
      const { data: row, error: readError } = await db.from('free_reward_accounts').select('country_code,tier').eq('user_id',user).single();
      if (readError) throw readError;
      if (row.tier !== 1 || row.country_code !== q.get('country')?.toUpperCase()) return reply(403, '0');
      const { error } = await db.rpc('free_reward_ad_action', { p_user_id: user, p_action: 'verify',
        p_attempt_id: attempt, p_ad_unit_id: q.get('ad_unit_id'), p_event_id: event });
      if (error) throw error;
      return reply(200, '1');
    }
    let amount: number;
    let reversal = false;
    if (provider === 'cpx') {
      const secret = Deno.env.get('CPX_SECURE_HASH');
      if (!secret || !secretMatches(q.get('hash') || q.get('secure_hash'), hash('md5', `${event}-${secret}`))) return reply(401, '0');
      if (!['1','2'].includes(q.get('status') || '')) return reply(400, '0');
      reversal = q.get('status') === '2';
      // CPX is configured to report user rewards in Credits. Its amount_local is
      // credits (not dollars or publisher revenue); convert at $0.13 per credit.
      if (Deno.env.get('CPX_REWARD_CURRENCY') !== 'Credits') return reply(503, '0');
      amount = creditUnitsToUsdMicros(q.get('amount') || q.get('amount_local'));
      if (!reversal && amount <= 0) return reply(400, '0');
    } else {
      const secret = Deno.env.get('TOROX_APP_TOKEN');
      const offer = q.get('offer_id') || q.get('oid');
      if (!secret || !offer || !secretMatches(q.get('sig'), hash('md5', `${offer}-${user}-${secret}`))) return reply(401, '0');
      // Torox's legacy signature does not bind amounts or event IDs. Require
      // its documented source IP as well as the private callback URL secret.
      const allowed = (Deno.env.get('TOROX_CALLBACK_IPS') || '44.212.211.226').split(',').map(s => s.trim());
      if (!allowed.includes(gatewayIP(req))) return reply(403, '0');
      if ((q.get('currency') || q.get('currency_name')) !== 'USD') return reply(400, '0');
      // The dashboard uses USD at 1 unit per USD. Convert user amount, not payout.
      amount = usdMicros(q.get('amount')); reversal = amount < 0;
      if (amount === 0) return reply(400, '0');
      if (event === '100') return reply(200, '1'); // Acknowledge the dashboard tester without minting funds.
    }
    const { error } = await db.rpc('free_reward_offer_callback', { p_provider: provider, p_event_id: event,
      p_user_id: user, p_amount_micros: amount, p_reversal: reversal });
    if (error) throw error;
    return reply(200, '1');
  } catch {
    return reply(500, '0'); // Retry without exposing signatures or callback URLs.
  }
});
