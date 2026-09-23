// Zustand Paywall Store: RevenueCat Credit Packs & Checkout Modal
import { create } from "zustand";
import {
  CREDIT_PACKAGES,
  purchaseCreditPackage,
  restorePurchases,
  logInRevenueCat,
} from "../services/revenuecat";
import { useAuthStore } from "./authStore";
import { supabase } from "../services/supabase";
import { CreditPackage } from "../types";

interface PaywallState {
  isOpen: boolean;
  packages: CreditPackage[];
  isPurchasing: boolean;
  selectedPackage: CreditPackage | null;
  error: string | null;
  successMessage: string | null;

  openPaywall: () => void;
  closePaywall: () => void;
  selectPackage: (pkg: CreditPackage) => void;
  buyPackage: (pkg: CreditPackage) => Promise<boolean>;
  restore: () => Promise<boolean>;
  clearFeedback: () => void;
}

export const usePaywallStore = create<PaywallState>((set, get) => ({
  isOpen: false,
  packages: CREDIT_PACKAGES,
  isPurchasing: false,
  selectedPackage: CREDIT_PACKAGES.find((p) => p.popular) || CREDIT_PACKAGES[1],
  error: null,
  successMessage: null,

  openPaywall: () => set({ isOpen: true, error: null, successMessage: null }),
  closePaywall: () => set({ isOpen: false, error: null, successMessage: null }),
  selectPackage: (pkg) => set({ selectedPackage: pkg }),

  buyPackage: async (pkg) => {
    if (get().isPurchasing) return false;
    try {
      set({ isPurchasing: true, error: null, successMessage: null });
      const accountId = useAuthStore.getState().session?.user?.id;
      if (!accountId || useAuthStore.getState().session?.user?.is_anonymous) throw new Error("Sign in before purchasing credits.");
      if (!await logInRevenueCat(accountId)) {
        throw new Error("Purchases are unavailable. Please try again later.");
      }
      const result = await purchaseCreditPackage(pkg);

      if (result.success && result.credits > 0) {
        // Only the verified webhook grants credits. Wait briefly for its ledger entry,
        // since the store purchase can finish before webhook delivery.
        let credited = false;
        for (let attempt = 0; result.transactionId && attempt < 5; attempt++) {
          if (useAuthStore.getState().session?.user?.id !== accountId) break;
          try {
            const { data } = await supabase.from("revenuecat_credit_grants")
              .select("event_id")
              .eq("user_id", accountId)
              .eq("transaction_id", result.transactionId)
              .maybeSingle();
            if (data) { credited = true; break; }
          } catch {
            // Payment succeeded; a verification timeout must not suggest buying again.
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 1000));
        }
        await useAuthStore.getState().refreshProfile();
        set({
          successMessage: credited
            ? `Added +${result.credits} Film Generation Credits!`
            : "Purchase received. Credits will appear after verification. Please check your balance shortly.",
          isPurchasing: false,
        });

        setTimeout(() => {
          get().closePaywall();
        }, 1800);

        return true;
      } else {
        set({ isPurchasing: false, error: result.error ?? null });
        return false;
      }
    } catch (err: any) {
      set({ error: err.message || "Purchase failed", isPurchasing: false });
      return false;
    }
  },

  restore: async () => {
    try {
      set({ isPurchasing: true, error: null });
      const result = await restorePurchases();
      await useAuthStore.getState().refreshProfile();
      set({
        isPurchasing: false,
        successMessage: result.success
          ? "Purchases restored successfully!"
          : "No purchases to restore",
      });
      return result.success;
    } catch (err: any) {
      set({ error: err.message || "Failed to restore", isPurchasing: false });
      return false;
    }
  },

  clearFeedback: () => set({ error: null, successMessage: null }),
}));
