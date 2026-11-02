import { hash } from './free-rewards.ts';

// The report is provider input, never the SDK's client-supplied impression data.
export function csvRows(input: string): string[][] {
  const rows: string[][] = []; let row: string[] = [], field = '', quoted = false;
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (quoted) {
      if (c === '"' && input[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && input[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some(v => v !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  if (quoted) throw new Error('Unterminated report field');
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}
const key = (v: string) => v.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
const text = (v: string) => v.trim().toLowerCase();
export type Impression = { id: string; user: string; at: number; unit: string; placement: string; network: string; nanos: number };
export function parseReport(csv: string, app: string, day: string): Impression[] {
  const rows = csvRows(csv); if (!rows.length) throw new Error('Empty revenue report');
  const headings = rows[0].map(key);
  const col = (name: string) => { const index = headings.indexOf(name); if (index < 0 || headings.lastIndexOf(name) !== index) throw new Error('Unrecognized revenue report columns'); return index; };
  const i = { user: col('userid'), at: col('eventtimestamp'), format: col('adunit'), network: col('adnetwork'),
    unit: col('mediationadunitid'), placement: col('placement'), revenue: col('revenue') };
  const result: Impression[] = [];
  for (const row of rows.slice(1)) {
    if (row.length !== headings.length) throw new Error('Malformed revenue report row');
    if (!['rewarded', 'rewardedvideo'].includes(key(row[i.format]))) continue;
    const user = text(row[i.user]);
    // Account IDs are assigned by our SDK initialization, not read from the client.
    if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(user)) continue;
    const dateText = row[i.at].trim();
    if (!/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(dateText) || !dateText.startsWith(day)) throw new Error('Unexpected impression timestamp');
    const at = Date.parse(dateText.replace(' ', 'T') + 'Z');
    if (!Number.isFinite(at)) throw new Error('Invalid impression timestamp');
    const unit = text(row[i.unit]), placement = text(row[i.placement]), network = key(row[i.network]);
    if (!unit || !placement || !network) continue; // Cannot match safely.
    const revenue = row[i.revenue].trim();
    if (!/^\d{1,2}(?:\.\d{1,18})?$/.test(revenue)) throw new Error('Invalid report revenue');
    const [whole, fraction = ''] = revenue.split('.');
    const nanos = Number(whole) * 1_000_000_000 + Number(fraction.slice(0, 9).padEnd(9, '0'));
    if (!Number.isSafeInteger(nanos) || nanos > 10_000_000_000) throw new Error('Report revenue exceeds limit');
    const id = hash('sha256', JSON.stringify([app, user, at, unit, placement, network]));
    result.push({ id, user, at, unit, placement, network, nanos });
  }
  return result;
}
export type Attempt = { id: string; user_id: string | null; app_key: string; ad_unit_id: string; placement: string;
  ad_network: string | null; created_at: string; rewarded_at: string | null; cancelled_at: string | null; reward_mode: string };
export function matchReports(rows: Impression[], attempts: Attempt[]) {
  const grouped = new Map<string, Attempt[]>();
  for (const a of attempts) if (a.user_id) {
    const list = grouped.get(a.user_id.toLowerCase()) || []; list.push(a); grouped.set(a.user_id.toLowerCase(), list);
  }
  for (const list of grouped.values()) list.sort((a,b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  const matches = new Map<string, { row: Impression; count: number; attempt: Attempt }>();
  for (const row of rows) {
    const list = grouped.get(row.user) || [];
    const candidates = list.filter((a, idx) => {
      const start = Math.floor(Date.parse(a.created_at) / 1000) * 1000;
      const end = idx + 1 < list.length ? Math.floor(Date.parse(list[idx + 1].created_at) / 1000) * 1000 : Infinity;
      const previous = idx ? Math.floor(Date.parse(list[idx - 1].created_at) / 1000) * 1000 : -Infinity;
      if (previous === start || end === start) return false; // Report times have one-second precision.
      return row.at >= start && row.at < end && row.at < start + 600000 &&
        text(a.ad_unit_id) === row.unit && text(a.placement) === row.placement;
    });
    // Consider cancelled, pending, and already-settled reservations for ambiguity.
    if (candidates.length !== 1) continue;
    const a = candidates[0];
    const prior = matches.get(a.id);
    matches.set(a.id, { row, count: (prior?.count || 0) + 1, attempt: a });
  }
  return [...matches.values()].filter(({ row, count, attempt }) => count === 1 && attempt.rewarded_at &&
    !attempt.cancelled_at && attempt.reward_mode === 'revenue' && !!attempt.ad_network &&
    key(attempt.ad_network) === row.network && row.at <= Date.parse(attempt.rewarded_at));
}
