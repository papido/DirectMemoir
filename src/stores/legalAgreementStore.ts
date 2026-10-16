import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";

export const LEGAL_VERSION = "2026-10-16.1";
const storageKey = (accountId: string) => `@directmemoir_legal_agreement:${accountId}`;

interface LegalAgreementState {
  acceptedAccountId: string | null;
  loadingAccountId: string | null;
  load: (accountId: string) => Promise<void>;
  accept: (accountId: string) => Promise<void>;
}

export const useLegalAgreementStore = create<LegalAgreementState>((set, get) => ({
  acceptedAccountId: null,
  loadingAccountId: null,
  load: async accountId => {
    if (get().acceptedAccountId === accountId) return;
    set({ loadingAccountId: accountId });
    try {
      const raw = await AsyncStorage.getItem(storageKey(accountId));
      const saved = raw ? JSON.parse(raw) : null;
      if (get().loadingAccountId === accountId && saved?.version === LEGAL_VERSION && saved?.adultDeclared === true && typeof saved?.acceptedAt === "string" && Number.isFinite(Date.parse(saved.acceptedAt))) {
        set({ acceptedAccountId: accountId });
      }
    } catch {
      // Missing or unreadable acknowledgment requires agreement again.
    } finally {
      if (get().loadingAccountId === accountId) set({ loadingAccountId: null });
    }
  },
  accept: async accountId => {
    await AsyncStorage.setItem(storageKey(accountId), JSON.stringify({
      version: LEGAL_VERSION,
      acceptedAt: new Date().toISOString(),
      adultDeclared: true,
    }));
    set({ acceptedAccountId: accountId });
  },
}));
