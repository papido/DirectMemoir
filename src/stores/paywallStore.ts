// Zustand Paywall Store: RevenueCat Credit Packs & Checkout Modal
import { create } from "zustand";
import {
  CREDIT_PACKAGES,
  purchaseCreditPackage,
  restorePurchases,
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
    try {
      set({ isPurchasing: true, error: null, successMessage: null });
      const result = await purchaseCreditPackage(pkg);

      if (result.success && result.credits > 0) {
        // 1. Immediately update credits locally so UI updates instantly
        useAuthStore.getState().updateCreditsLocally(result.credits);

        // 2. Persist to Supabase profiles atomically via RPC if signed in
        const currentUser = useAuthStore.getState().user;
        if (currentUser?.id && !currentUser.id.startsWith("guest_")) {
          try {
            await supabase.rpc("grant_purchased_credits", {
              p_rc_customer_id: currentUser.id,
              p_credits: result.credits,
            });
          } catch (rpcErr) {
            console.warn(
              "[PaywallStore] Direct credit grant sync warning:",
              rpcErr,
            );
          }
        }

        // 3. Refresh authenticated profile from Supabase
        await useAuthStore.getState().refreshProfile();

        set({
          successMessage: `🎬 Successfully added +${result.credits} Film Generation Credits!`,
          isPurchasing: false,
        });

        setTimeout(() => {
          get().closePaywall();
        }, 1800);

        return true;
      } else {
        set({ isPurchasing: false });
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
