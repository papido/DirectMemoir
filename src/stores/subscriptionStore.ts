import { create } from 'zustand';
import { CustomerInfo, PurchasesOfferings, PurchasesPackage } from 'react-native-purchases';
import { PAYWALL_RESULT } from 'react-native-purchases-ui';
import {
  setupRevenueCat,
  isDirectMemoirPro,
  getCustomerInfo,
  getOfferings,
  purchasePackage,
  restorePurchases,
  presentPaywall,
  presentPaywallIfNeeded,
  presentCustomerCenter,
  addCustomerInfoUpdateListener,
  ENTITLEMENT_ID,
} from '../services/revenuecat';

interface SubscriptionState {
  isPro: boolean;
  isLoading: boolean;
  customerInfo: CustomerInfo | null;
  offerings: PurchasesOfferings | null;
  error: string | null;

  initialize: (userId?: string) => Promise<void>;
  refreshStatus: () => Promise<void>;
  buySubscription: (pkg: PurchasesPackage) => Promise<boolean>;
  restore: () => Promise<boolean>;
  openPaywall: () => Promise<PAYWALL_RESULT>;
  openPaywallIfNeeded: () => Promise<PAYWALL_RESULT>;
  openCustomerCenter: () => Promise<void>;
}

export const useSubscriptionStore = create<SubscriptionState>((set, get) => ({
  isPro: false,
  isLoading: true,
  customerInfo: null,
  offerings: null,
  error: null,

  initialize: async (userId?: string) => {
    set({ isLoading: true, error: null });
    try {
      await setupRevenueCat(userId);

      // Listen for real-time customer info changes
      addCustomerInfoUpdateListener(async (info) => {
        const pro = await isDirectMemoirPro(info);
        set({ customerInfo: info, isPro: pro });
      });

      const info = await getCustomerInfo();
      const offerings = await getOfferings();
      const pro = info ? await isDirectMemoirPro(info) : false;

      set({
        customerInfo: info,
        offerings,
        isPro: pro,
        isLoading: false,
      });
    } catch (err: any) {
      set({ error: err.message || 'Subscription initialization failed', isLoading: false });
    }
  },

  refreshStatus: async () => {
    try {
      const info = await getCustomerInfo();
      const pro = info ? await isDirectMemoirPro(info) : false;
      set({ customerInfo: info, isPro: pro });
    } catch (err: any) {
      console.error('[SubscriptionStore] Error refreshing status:', err);
    }
  },

  buySubscription: async (pkg: PurchasesPackage) => {
    set({ isLoading: true, error: null });
    const result = await purchasePackage(pkg);
    set({ isLoading: false });

    if (result.success) {
      set({ isPro: result.isPro });
      return true;
    }

    if (result.error) {
      set({ error: result.error });
    }

    return false;
  },

  restore: async () => {
    set({ isLoading: true, error: null });
    const result = await restorePurchases();
    set({ isLoading: false });

    if (result.success) {
      set({ isPro: result.isPro });
      return true;
    }

    if (result.error) {
      set({ error: result.error });
    }

    return false;
  },

  openPaywall: async () => {
    const result = await presentPaywall();
    if (result === PAYWALL_RESULT.PURCHASED || result === PAYWALL_RESULT.RESTORED) {
      await get().refreshStatus();
    }
    return result;
  },

  openPaywallIfNeeded: async () => {
    const result = await presentPaywallIfNeeded();
    if (result === PAYWALL_RESULT.PURCHASED || result === PAYWALL_RESULT.RESTORED) {
      await get().refreshStatus();
    }
    return result;
  },

  openCustomerCenter: async () => {
    await presentCustomerCenter();
    await get().refreshStatus();
  },
}));
