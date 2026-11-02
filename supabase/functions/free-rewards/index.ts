import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0';
import { gatewayIP, hash, quickSurveys, safeProviderURL } from '../_shared/free-rewards.ts';
import { AdLocationError, verifyAdLocation } from '../_shared/ad-location.ts';
import { AdNetworkError, checkIosAdNetwork, requireIosAdNetwork } from '../_shared/ad-network.ts';

const headers = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Cache-Control': 'no-store' };
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });
const surveys = new Map<string, { until: number; data: unknown }>();
// Keep rewarded ads off in both the mobile client and this endpoint until
// intentionally re-enabled. Environment flags cannot override this kill switch.
const LEVELPLAY_REWARDED_ADS_ENABLED = false;
// Stop new CPX inventory requests until intentionally re-enabled.
const CPX_RESEARCH_ENABLED = false;

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers });
  if (req.method !== 'POST') return reply(405, { error: 'Method not allowed' });
  if (Deno.env.get('FREE_REWARDS_ENABLED') !== 'true') return reply(503, { error: 'Free rewards are not available yet.' });
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const token = req.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1];
  if (!token) return reply(401, { error: 'Sign in to earn free credits.' });
  const { data: { user }, error: authError } = await db.auth.getUser(token);
  if (authError || !user || user.is_anonymous) return reply(401, { error: 'Sign in to earn free credits.' });
  let body: any;
  try { body = await req.json(); } catch { return reply(400, { error: 'Invalid JSON' }); }
  if (!['bootstrap','status','surveys','torox','ad-network','ad-check','ad-start','ad-cancel','ad-closed','ad-impression'].includes(body?.action)) return reply(400, { error: 'Unknown action' });
  const action = async (name: string, params: Record<string, unknown> = {}) => {
    const { data, error } = await db.rpc('free_reward_ad_action', { p_user_id: user.id, p_action: name, ...params });
    if (error) throw new Error(error.message);
    return data;
  };
  try {
    const state = await action('status');

    const cpxReady = CPX_RESEARCH_ENABLED && !!(Deno.env.get('CPX_APP_ID') && Deno.env.get('CPX_SECURE_HASH') && Deno.env.get('CPX_CALLBACK_SECRET'));
    const toroxReady = !!(Deno.env.get('TOROX_PLACEMENT_ID') && Deno.env.get('TOROX_APP_TOKEN') && Deno.env.get('TOROX_CALLBACK_SECRET'));
    const platform = body.platform === 'ios' ? 'IOS' : body.platform === 'android' ? 'ANDROID' : null;
    const appKey = platform && Deno.env.get(`LEVELPLAY_APP_KEY_${platform}`);
    const adUnitId = platform && Deno.env.get(`LEVELPLAY_REWARDED_AD_UNIT_${platform}`);
    const placement = Deno.env.get('LEVELPLAY_REWARDED_PLACEMENT') || 'EarnCredit';
    const testUsers = (Deno.env.get('LEVELPLAY_TEST_USER_IDS') || '').split(',').map(id => id.trim());
    const rolloutAllowed = (Deno.env.get('LEVELPLAY_ADS_ENABLED') === 'true' && Deno.env.get('LEVELPLAY_REVENUE_PIPELINE_READY') === 'true') ||
      (Deno.env.get('LEVELPLAY_REVENUE_STAGING_ENABLED') === 'true' && testUsers.includes(user.id));
    const adsEnabled = LEVELPLAY_REWARDED_ADS_ENABLED && !!(platform && appKey && adUnitId && body.adClientVersion === 4 &&
      rolloutAllowed &&
      (platform !== 'ANDROID' || Deno.env.get('IPINFO_TOKEN')) &&
      Deno.env.get('LEVELPLAY_REPORT_SECRET_KEY') && Deno.env.get('LEVELPLAY_REPORT_REFRESH_TOKEN') && Deno.env.get('LEVELPLAY_REVENUE_JOB_SECRET') &&
      Deno.env.get('LEVELPLAY_PRIVATE_KEY') && Deno.env.get('LEVELPLAY_CALLBACK_SECRET'));
    const adAction = async (name: string, params: Record<string, unknown> = {}) => {
      const { data, error } = await db.rpc('levelplay_reward_action', { p_user_id: user.id, p_action: name, ...params });
      if (error) throw new Error(error.message);
      return data;
    };
    const capabilities = { adsEnabled, cpxEnabled: cpxReady, toroxEnabled: toroxReady,
      adConfig: adsEnabled ? { appKey, adUnitId, placement } : null };
    if (body.action === 'ad-network') {
      if (!adsEnabled || platform !== 'IOS') return reply(503, { error: 'Rewarded ads are unavailable.', code: 'NETWORK_CHECK_UNAVAILABLE' });
      const blocked = await checkIosAdNetwork(req, Deno.env.get('PROXYCHECK_API_KEY'));
      return reply(200, { adNetworkStatus: blocked ? 'blocked' : 'allowed' });
    }
    if (body.action === 'ad-check' || body.action === 'ad-start') {
      if (!adsEnabled) return reply(503, { error: 'Rewarded ads are unavailable.' });
      if (platform === 'IOS') await requireIosAdNetwork(req, Deno.env.get('PROXYCHECK_API_KEY'));
      if (platform === 'ANDROID') await verifyAdLocation(req, body.locationSignals, body.platform, Deno.env.get('IPINFO_TOKEN'));
      if (body.action === 'ad-check') return reply(200, { eligible: true });
      return reply(200, { ...await adAction('start', { p_app_key: appKey, p_ad_unit_id: adUnitId, p_placement: placement, p_ad_network: 'revenue-v2' }), ...capabilities });
    }
    if (body.action === 'ad-cancel' || body.action === 'ad-closed') {
      if (typeof body.attemptId !== 'string' || !/^[a-f\d-]{36}$/i.test(body.attemptId)) return reply(400, { error: 'Invalid ad attempt' });
      return reply(200, { ...await adAction(body.action === 'ad-closed' ? 'close' : 'cancel', { p_attempt_id: body.attemptId }), ...capabilities });
    }
    if (body.action === 'ad-impression') {
      if (typeof body.attemptId !== 'string' || !/^[a-f\d-]{36}$/i.test(body.attemptId) || !body.impression || typeof body.impression !== 'object') return reply(400, { error: 'Invalid ad impression' });
      const value = body.impression;
      const clean = (v: unknown, max: number) => typeof v === 'string' ? v.slice(0, max) : null;
      const data = { auctionId: clean(value.auctionId, 200), country: clean(value.country, 2),
        adNetwork: clean(value.adNetwork, 100), precision: clean(value.precision, 30),
        revenue: typeof value.revenue === 'number' && Number.isFinite(value.revenue) && value.revenue >= 0 && value.revenue <= 10 ? value.revenue : null };
      const { error } = await db.rpc('record_levelplay_impression', { p_user_id: user.id, p_attempt_id: body.attemptId, p_data: data });
      if (error) throw new Error(error.message);
      return reply(200, { recorded: true });
    }
    if (body.action === 'surveys') {
      if (!cpxReady) return reply(200, { available: false, surveys: [] });
      const clientIP = gatewayIP(req);
      const cacheKey = `${user.id}:${clientIP}`;
      const cached = surveys.get(cacheKey);
      if (cached && cached.until > Date.now()) return reply(200, cached.data);
      await action('provider_open');
      const url = new URL('https://live-api.cpx-research.com/api/get-surveys.php');
      const params = { app_id: Deno.env.get('CPX_APP_ID')!, ext_user_id: user.id,
        secure_hash: hash('md5', `${user.id}-${Deno.env.get('CPX_SECURE_HASH')}`),
        // CPX requires the user's connection IP for survey matching. Pass it
        // through without a separate country or VPN lookup.
        ip_user: clientIP, output_method: 'api', limit: '50', user_agent: req.headers.get('user-agent') || '' };
      Object.entries(params).forEach(([k,v]) => url.searchParams.set(k,v));
      const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error('Survey availability could not be checked.');
      const results = quickSurveys(await response.json(), 5);
      const data = { available: results.length > 0, surveys: results, expiresAt: new Date(Date.now() + 120000).toISOString() };
      if (surveys.size > 1000) surveys.clear();
      surveys.set(cacheKey, { until: Date.now() + 120000, data });
      return reply(200, data);
    }
    if (body.action === 'torox') {
      if (!toroxReady) return reply(503, { error: 'Games and tasks are unavailable.' });
      await action('provider_open');
      const url = new URL('https://api.wall.torox.io/partner/session');
      url.searchParams.set('placement_id', Deno.env.get('TOROX_PLACEMENT_ID')!);
      url.searchParams.set('token', Deno.env.get('TOROX_APP_TOKEN')!);
      const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ player: { uid: user.id } }), signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error('Games and tasks could not be opened.');
      const result = await response.json();
      const wallURL = result.ok && safeProviderURL(result.wall_url, 'torox');
      if (!wallURL) throw new Error('Games and tasks could not be opened.');
      return reply(200, { url: wallURL });
    }
    // Only new native clients need the LevelPlay ledger. Older installed apps
    // continue to use the survey API while this migration/build rolls out.
    const adState = [1,2,3,4].includes(body.adClientVersion) ? await adAction('status') : {};
    return reply(200, { ...state, ...adState, ...capabilities });
  } catch (error) {
    // Never log provider URLs: they contain credentials or per-user wall tokens.
    const status = error instanceof AdLocationError || error instanceof AdNetworkError ? error.status : 409;
    return reply(status, { error: error instanceof Error ? error.message : 'Could not load free rewards.',
      ...(error instanceof AdNetworkError ? { code: error.code } : {}) });
  }
});
