import { AppState, Platform } from "react-native";
import Constants, { ExecutionEnvironment } from "expo-constants";
import Purchases, {
  CustomerInfo,
  LOG_LEVEL,
  PurchasesError,
  PURCHASES_ERROR_CODE,
  PurchasesOfferings,
  PurchasesPackage,
} from "react-native-purchases";
import RevenueCatUI, { PAYWALL_RESULT } from "react-native-purchases-ui";
import { CreditPackage } from "../types";

// Detect if running inside Expo Go client where custom native modules (RevenueCat) are unavailable
export const isExpoGo =
  Constants.executionEnvironment === ExecutionEnvironment.StoreClient;

// ==============================================================================
// RevenueCat Configuration & Constants
// ==============================================================================

export const ENTITLEMENT_ID = "directmemoir_pro";

export const PRODUCT_IDS = {
  LIFETIME: "lifetime",
  YEARLY: "yearly",
  MONTHLY: "monthly",
} as const;

// Never substitute a Test Store key when platform configuration is missing.
const REVENUECAT_API_KEY = Platform.select({
  ios: process.env.EXPO_PUBLIC_REVENUECAT_APPLE_KEY,
  android: process.env.EXPO_PUBLIC_REVENUECAT_GOOGLE_KEY,
})?.trim();

function hasValidPurchaseKey(): boolean {
  const prefix = Platform.OS === "ios" ? "appl_" : "goog_";
  return !!REVENUECAT_API_KEY?.startsWith(prefix);
}

let isConfigured = false;
let configuredUserId: string | null = null;
let deferredUserId: string | null = null;
let identitySubscription: ReturnType<typeof AppState.addEventListener> | null =
  null;

function clearDeferredIdentity() {
  deferredUserId = null;
  identitySubscription?.remove();
  identitySubscription = null;
}

const CREDIT_PRODUCT_IDS: Record<number, { appStore: string; other: string }> =
  {
    2: { appStore: "directmemoir_2_credits", other: "2cred" },
    4: { appStore: "directmemoir_4_credits", other: "4cred" },
    7: { appStore: "directmemoir_7_credits", other: "7cred" },
    16: { appStore: "directmemoir_16_credits", other: "16cred" },
  };

const preferredCreditProductId = (credits: number): string => {
  const ids = CREDIT_PRODUCT_IDS[credits];
  return Platform.OS === "ios" ? ids.appStore : ids.other;
};

// Pre-defined credit packages for consumable in-app purchases
export const CREDIT_PACKAGES: CreditPackage[] = [
  {
    id: "pack_mini",
    identifier: preferredCreditProductId(2),
    title: "Mini Pack (2 Credits)",
    subtitle: "2 Scenes",
    credits: 2,
    priceString: "$0.99",
    popular: false,
  },
  {
    id: "pack_pocket",
    identifier: preferredCreditProductId(4),
    title: "Pocket Pack (4 Credits)",
    subtitle: "1 Full Film (4 scenes)",
    credits: 4,
    priceString: "$1.99",
    popular: false,
  },
  {
    id: "pack_creator",
    identifier: preferredCreditProductId(7),
    title: "Creator Pack (7 Credits)",
    subtitle: "1 Full Film + 3 Scenes",
    credits: 7,
    priceString: "$2.99",
    popular: true,
  },
  {
    id: "pack_director",
    identifier: preferredCreditProductId(16),
    title: "Director Pass (16 Credits)",
    subtitle: "4 Full Films OR 16 Scenes",
    credits: 16,
    priceString: "$5.99",
    bestValue: true,
  },
];

// ==============================================================================
// Initialization & Customer Management
// ==============================================================================

/**
 * Configure the RevenueCat Purchases SDK
 */
export async function setupRevenueCat(appUserID?: string): Promise<void> {
  if (Platform.OS === "web" || isExpoGo) {
    console.log("[RevenueCat] Purchases are unavailable in Web / Expo Go.");
    return;
  }

  if (isConfigured) return;
  if (!hasValidPurchaseKey()) {
    console.error(
      "[RevenueCat] Missing or invalid platform API key; purchases disabled.",
    );
    return;
  }

  try {
    if (__DEV__) {
      Purchases.setLogLevel(LOG_LEVEL.DEBUG);
    }

    await Purchases.configure({
      apiKey: REVENUECAT_API_KEY!,
      appUserID: appUserID || null,
    });

    isConfigured = true;
    configuredUserId = appUserID || null;
    console.log(
      "[RevenueCat] Initialized successfully with entitlement:",
      ENTITLEMENT_ID,
    );
  } catch (error) {
    console.error("[RevenueCat] Error during configuration:", error);
  }
}

// Aliases for compatibility
export const initRevenueCat = setupRevenueCat;

/** Profile refreshes must not repeatedly log in or start purchase networking in the background. */
export async function identifyUser(userId: string): Promise<void> {
  if (Platform.OS === "web" || isExpoGo) return;
  clearDeferredIdentity();
  if (isConfigured && configuredUserId === userId) return;
  if (AppState.currentState !== "active") {
    deferredUserId = userId;
    identitySubscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") return;
      const nextUserId = deferredUserId;
      clearDeferredIdentity();
      if (nextUserId) void identifyUser(nextUserId);
    });
    return;
  }
  await logInRevenueCat(userId);
}

/**
 * Log in a user with a specific user identifier (e.g. Supabase Auth UID)
 */
export async function logInRevenueCat(
  userId: string,
): Promise<CustomerInfo | null> {
  clearDeferredIdentity();
  if (Platform.OS === "web" || isExpoGo) return null;

  if (!isConfigured) {
    await setupRevenueCat(userId);
    if (!isConfigured) return null;
  }

  try {
    if (configuredUserId === userId) return await getCustomerInfo();
    const { customerInfo } = await Purchases.logIn(userId);
    configuredUserId = userId;
    return customerInfo;
  } catch (error) {
    console.error("[RevenueCat] Error logging in user:", error);
    return null;
  }
}

/**
 * Log out the current user (resets to anonymous app user ID)
 */
export async function logOutRevenueCat(): Promise<CustomerInfo | null> {
  clearDeferredIdentity();
  if (!isConfigured || Platform.OS === "web") return null;

  try {
    const info = await Purchases.logOut();
    configuredUserId = null;
    return info;
  } catch (error) {
    console.error("[RevenueCat] Error logging out user:", error);
    return null;
  }
}

// ==============================================================================
// Entitlements & Customer Info
// ==============================================================================

/**
 * Check if the customer has the active 'directmemoir_pro' entitlement
 */
export async function isDirectMemoirPro(
  customerInfo?: CustomerInfo,
): Promise<boolean> {
  try {
    const info = customerInfo || (await Purchases.getCustomerInfo());
    const entitlement = info.entitlements.active[ENTITLEMENT_ID];
    return typeof entitlement !== "undefined";
  } catch (error) {
    console.error("[RevenueCat] Error checking entitlement:", error);
    return false;
  }
}

/**
 * Fetch latest customer info
 */
export async function getCustomerInfo(): Promise<CustomerInfo | null> {
  if (!isConfigured || Platform.OS === "web") return null;

  try {
    return await Purchases.getCustomerInfo();
  } catch (error) {
    console.error("[RevenueCat] Error fetching customer info:", error);
    return null;
  }
}

/**
 * Subscribe to real-time CustomerInfo updates
 */
export function addCustomerInfoUpdateListener(
  listener: (info: CustomerInfo) => void,
): () => void {
  if (!isConfigured || Platform.OS === "web") return () => {};

  Purchases.addCustomerInfoUpdateListener(listener);
  return () => {
    Purchases.removeCustomerInfoUpdateListener(listener);
  };
}

// ==============================================================================
// Offerings & Products
// ==============================================================================

/**
 * Fetch current offerings and packages (Lifetime, Yearly, Monthly)
 */
export async function getOfferings(): Promise<PurchasesOfferings | null> {
  if (!isConfigured || Platform.OS === "web") return null;

  try {
    return await Purchases.getOfferings();
  } catch (error) {
    console.error("[RevenueCat] Error fetching offerings:", error);
    return null;
  }
}

// ==============================================================================
// Purchase & Restore
// ==============================================================================

export interface PurchaseResult {
  success: boolean;
  isPro: boolean;
  cancelled: boolean;
  error?: string;
}

/**
 * Purchase a selected package (e.g. lifetime, yearly, monthly)
 */
export async function purchasePackage(
  pkg: PurchasesPackage,
): Promise<PurchaseResult> {
  if (!isConfigured || Platform.OS === "web") {
    return {
      success: false,
      isPro: false,
      cancelled: false,
      error: "Purchases not supported on web",
    };
  }

  try {
    const { customerInfo } = await Purchases.purchasePackage(pkg);
    const isPro = await isDirectMemoirPro(customerInfo);
    return { success: true, isPro, cancelled: false };
  } catch (error: any) {
    const purchasesError = error as PurchasesError;
    if (purchasesError.code === PURCHASES_ERROR_CODE.PURCHASE_CANCELLED_ERROR) {
      return { success: false, isPro: false, cancelled: true };
    }
    console.error("[RevenueCat] Purchase failed:", purchasesError.message);
    return {
      success: false,
      isPro: false,
      cancelled: false,
      error: purchasesError.message,
    };
  }
}

/**
 * Purchase a consumable credit pack through the native store.
 */
export async function purchaseCreditPackage(pkg: CreditPackage): Promise<{
  success: boolean;
  credits: number;
  transactionId?: string;
  error?: string;
}> {
  if (Platform.OS === "web" || isExpoGo || !isConfigured) {
    return {
      success: false,
      credits: 0,
      error: "Purchases are unavailable. Please try again later.",
    };
  }

  try {
    const offerings = await Purchases.getOfferings();
    const ids = CREDIT_PRODUCT_IDS[pkg.credits];
    const candidateIds = [pkg.identifier, ids?.appStore, ids?.other].filter(
      (id): id is string => Boolean(id),
    );
    const targetPkg = candidateIds
      .map((id) =>
        offerings.current?.availablePackages.find(
          (p: PurchasesPackage) => p.product.identifier === id,
        ),
      )
      .find((candidate) => Boolean(candidate));
    if (!targetPkg) {
      return {
        success: false,
        credits: 0,
        error: "This credit pack is currently unavailable.",
      };
    }
    const { transaction } = await Purchases.purchasePackage(targetPkg);
    return {
      success: true,
      credits: pkg.credits,
      transactionId: transaction.transactionIdentifier,
    };
  } catch (err: any) {
    if (
      err.userCancelled ||
      err.code === PURCHASES_ERROR_CODE.PURCHASE_CANCELLED_ERROR
    ) {
      return { success: false, credits: 0 };
    }
    return {
      success: false,
      credits: 0,
      error: "Purchase could not be completed. Please try again.",
    };
  }
}

/**
 * Restore previous purchases across app reinstalls/devices
 */
export async function restorePurchases(): Promise<PurchaseResult> {
  if (!isConfigured || Platform.OS === "web") {
    return {
      success: false,
      isPro: false,
      cancelled: false,
      error: "Purchases not supported on web",
    };
  }

  try {
    const customerInfo = await Purchases.restorePurchases();
    const isPro = await isDirectMemoirPro(customerInfo);
    return { success: true, isPro, cancelled: false };
  } catch (error: any) {
    const purchasesError = error as PurchasesError;
    console.error(
      "[RevenueCat] Restore purchases error:",
      purchasesError.message,
    );
    return {
      success: false,
      isPro: false,
      cancelled: false,
      error: purchasesError.message,
    };
  }
}

// ==============================================================================
// RevenueCat Paywalls & Customer Center (UI Tools)
// ==============================================================================

/**
 * Present the RevenueCat-hosted native Paywall UI
 */
export async function presentPaywall(): Promise<PAYWALL_RESULT> {
  if (Platform.OS === "web" || isExpoGo) return PAYWALL_RESULT.NOT_PRESENTED;

  try {
    return await RevenueCatUI.presentPaywall();
  } catch (error) {
    console.error("[RevenueCat] Error presenting paywall:", error);
    return PAYWALL_RESULT.ERROR;
  }
}

/**
 * Present the RevenueCat Paywall UI ONLY if the user is not entitled to 'directmemoir_pro'
 */
export async function presentPaywallIfNeeded(): Promise<PAYWALL_RESULT> {
  if (Platform.OS === "web" || isExpoGo) return PAYWALL_RESULT.NOT_PRESENTED;

  try {
    return await RevenueCatUI.presentPaywallIfNeeded({
      requiredEntitlementIdentifier: ENTITLEMENT_ID,
    });
  } catch (error) {
    console.error("[RevenueCat] Error presenting paywall if needed:", error);
    return PAYWALL_RESULT.ERROR;
  }
}

/**
 * Present the RevenueCat Customer Center for self-service subscription management
 */
export async function presentCustomerCenter(): Promise<void> {
  if (Platform.OS === "web" || isExpoGo) return;

  try {
    await RevenueCatUI.presentCustomerCenter();
  } catch (error) {
    console.error("[RevenueCat] Error presenting Customer Center:", error);
  }
}
