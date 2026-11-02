import { Platform } from 'react-native';
import { supabase } from './supabase';
import { nativeAdsAvailable } from './rewardedAds';

// Keep CPX survey discovery and entry points disabled until intentionally re-enabled.
export const CPX_RESEARCH_ENABLED = false;

export type AdConfig = { appKey: string; adUnitId: string; placement: string };
export type AdStatus = {
  balance: number; serverNow: string; adDailyLimit: number; adRemaining: number;
  adResetsAt: string; adPendingId: string | null; adPendingUntil: string | null;
  adAttemptId?: string; granted?: boolean;
  adRevenueNanos?: number; adRevenuePending?: number;
  adNextAllowedAt?: string | null; adCooldownUntil?: string | null;
  adBatchCompleted?: number; adBatchLimit?: number;
};

export type RewardStatus = {
  tier: 1 | 2 | 3 | null; country: string | null; serverNow: string; balance: number;
  adsCompleted: number; nextAdAt: string | null; cooldownUntil: string | null;
  attemptId: string | null; attemptClosed: boolean; attemptExpiresAt: string | null;
  offerMicros: number; adsEnabled: boolean; cpxEnabled: boolean; toroxEnabled: boolean;
  adConfig?: AdConfig | null; adDailyLimit?: number; adRemaining?: number;
  adResetsAt?: string; adPendingId?: string | null; adPendingUntil?: string | null;
  adRevenueNanos?: number; adRevenuePending?: number;
  adNextAllowedAt?: string | null; adCooldownUntil?: string | null;
  adBatchCompleted?: number; adBatchLimit?: number;
};
export type Survey = { id: string; minutes: number; url: string };
export type SurveyResult = { available: boolean; surveys: Survey[]; expiresAt?: string };

export class RewardRequestError extends Error {
  constructor(message: string, public code?: string) { super(message); }
}

export async function rewardRequest<T>(action: string, extra: Record<string, unknown> = {}): Promise<T> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session || session.user.is_anonymous) throw new Error('Sign in to earn free credits.');
  const { data, error } = await supabase.functions.invoke('free-rewards', {
    headers: { Authorization: `Bearer ${session.access_token}` },
    body: { ...extra, action, platform: Platform.OS, adClientVersion: nativeAdsAvailable() ? 4 : undefined },
    timeout: 25000,
  });
  if (error) {
    let message = 'Free rewards could not be loaded. Please try again.';
    let code: string | undefined;
    try { const body = await error.context.json(); message = body?.error || message; code = body?.code; } catch { /* transport failure */ }
    throw new RewardRequestError(message, code);
  }
  return data as T;
}
