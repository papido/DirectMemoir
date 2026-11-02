import type { RewardStatus } from './freeRewards';

// Use the server timestamp plus elapsed monotonic time. Changing the device's
// clock cannot make the countdown expire early; the API also enforces it.
export function adWait(status: Pick<RewardStatus, 'serverNow' | 'adNextAllowedAt' | 'adCooldownUntil'> | null,
  receivedAt: number | null, now = performance.now()): { seconds: number; cooldown: boolean } {
  if (!status || receivedAt === null) return { seconds: 0, cooldown: false };
  const serverNow = Date.parse(status.serverNow) + Math.max(0, now - receivedAt);
  const next = status.adNextAllowedAt ? Date.parse(status.adNextAllowedAt) : 0;
  const cooldown = status.adCooldownUntil ? Date.parse(status.adCooldownUntil) : 0;
  const remaining = Math.max(next || 0, cooldown || 0) - serverNow;
  return { seconds: Number.isFinite(remaining) ? Math.max(0, Math.ceil(remaining / 1000)) : 0,
    cooldown: cooldown > serverNow };
}

export function adWaitLabel(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
