import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0';
import { secretMatches } from '../_shared/free-rewards.ts';
import { matchReports, parseReport, type Attempt } from '../_shared/levelplay-report.ts';

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
Deno.serve(async req => {
  if (req.method !== 'POST') return reply(405, { error: 'Method not allowed' });
  if (!secretMatches(req.headers.get('x-revenue-job-token'), Deno.env.get('LEVELPLAY_REVENUE_JOB_SECRET'))) return reply(401, { error: 'Unauthorized' });
  try {
    const body = await req.json();
    const age = Number(body.ageDays), platform = body.platform;
    if (!Number.isInteger(age) || age < 4 || age > 13 || !['IOS','ANDROID'].includes(platform)) return reply(400, { error: 'Invalid report selection' });
    const app = Deno.env.get(`LEVELPLAY_APP_KEY_${platform}`);
    const secret = Deno.env.get('LEVELPLAY_REPORT_SECRET_KEY'), refresh = Deno.env.get('LEVELPLAY_REPORT_REFRESH_TOKEN');
    if (!app) return reply(200, { skipped: 'Platform not configured' });
    if (!secret || !refresh) return reply(503, { error: 'Revenue report is not configured' });
    const now = new Date();
    const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - age));
    const day = date.toISOString().slice(0,10);
    const auth = await fetch('https://platform.ironsrc.com/partners/publisher/auth', { headers: { secretkey: secret, refreshToken: refresh }, signal: AbortSignal.timeout(15000) });
    if (!auth.ok) throw new Error('LevelPlay authentication failed');
    const token = (await auth.text()).trim().replace(/^"|"$/g, '');
    if (!token || token.length > 8192 || /[\r\n]/.test(token)) throw new Error('Invalid report authentication');
    const rows = [];
    // Include the next UTC day so two impressions around midnight cannot be
    // mistaken for one. Both reports have finished the provider's revision window.
    for (const reportDay of [day, new Date(date.getTime() + 86400000).toISOString().slice(0,10)]) {
      const endpoint = new URL('https://platform.ironsrc.com/partners/adRevenueMeasurements/v4');
      endpoint.searchParams.set('appKey', app); endpoint.searchParams.set('date', reportDay);
      const response = await fetch(endpoint, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30000) });
      if (!response.ok) throw new Error('LevelPlay report request failed');
      const data = await response.json();
      if (!Array.isArray(data.urls) || data.urls.length < 1 || data.urls.length > 100) throw new Error('Invalid report response');
      for (const address of data.urls) {
        const url = new URL(address);
        if (url.protocol !== 'https:' || url.hostname !== 'user-ad-revenue.s3.amazonaws.com' || url.username || url.password) throw new Error('Unexpected report host');
        const file = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(60000) });
        if (!file.ok || !file.body) throw new Error('Revenue report download failed');
        const stream = file.body.pipeThrough(new DecompressionStream('gzip'));
        const csv = await new Response(stream).text();
        if (csv.length > 100_000_000) throw new Error('Revenue report too large');
        rows.push(...parseReport(csv, app, reportDay));
      }
    }
    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const attempts: Attempt[] = [];
    const from = new Date(date.getTime() - 600000).toISOString();
    const until = new Date(date.getTime() + 86400000 + 600000).toISOString();
    for (let offset = 0;; offset += 1000) {
      const { data: page, error } = await db.from('levelplay_reward_attempts')
        .select('id,user_id,app_key,ad_unit_id,placement,ad_network,created_at,rewarded_at,cancelled_at,reward_mode')
        .eq('app_key', app).gte('created_at', from).lt('created_at', until).order('created_at').order('id').range(offset,offset+999);
      if (error) throw error;
      attempts.push(...page); if (page.length < 1000) break;
      if (offset >= 99000) throw new Error('Too many attempts to reconcile in one report');
    }
    const matches = matchReports(rows, attempts).filter(({ attempt }) => {
      const start = Date.parse(attempt.created_at);
      return start >= date.getTime() && start < date.getTime() + 86400000;
    });
    const completed = attempts.filter(a => {
      const start = Date.parse(a.created_at);
      return start >= date.getTime() && start < date.getTime() + 86400000 && a.reward_mode === 'revenue' && a.rewarded_at && !a.cancelled_at;
    }).length;
    let settled = 0, duplicate = 0;
    for (const { attempt, row } of matches) {
      const { data: result, error } = await db.rpc('settle_levelplay_revenue', { p_attempt_id: attempt.id, p_report_id: row.id, p_revenue_nanos: row.nanos });
      if (error) throw error;
      if (result?.duplicate) duplicate++; else settled++;
    }
    return reply(200, { day, platform, reportRows: rows.length, completed, matches: matches.length,
      unmatched: Math.max(0, completed - matches.length), settled, duplicate });
  } catch {
    // Provider response URLs and credentials must never be logged.
    console.error('LevelPlay revenue reconciliation failed');
    return reply(500, { error: 'Revenue reconciliation failed' });
  }
});
