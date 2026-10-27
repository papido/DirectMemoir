/// <reference path="../deno.d.ts" />
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.0";

const products = new Set([
  "2cred", "4cred", "7cred", "16cred",
  "directmemoir_2_credits", "directmemoir_4_credits", "directmemoir_7_credits", "directmemoir_16_credits",
  "cinerelay_1_film", "cinerelay_5_films", "cinerelay_15_films",
]);
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json" },
});

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return reply(405, { error: "Method not allowed" });
  const secret = Deno.env.get("REVENUECAT_WEBHOOK_SECRET");
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const environment = Deno.env.get("REVENUECAT_PURCHASE_ENVIRONMENT") || "PRODUCTION";
  // Fail closed: an absent secret must never turn this into an unauthenticated grant endpoint.
  if (!secret || !url || !key || !["PRODUCTION", "SANDBOX"].includes(environment)) {
    return reply(503, { error: "Webhook is not configured" });
  }
  if (req.headers.get("Authorization") !== `Bearer ${secret}`) {
    return reply(401, { error: "Unauthorized" });
  }

  let payload;
  try { payload = await req.json(); }
  catch { return reply(400, { error: "Invalid JSON" }); }
  const event = payload?.event;
  if (!event || typeof event.type !== "string") return reply(400, { error: "Missing event" });
  // Credit packs are consumables. Subscription, dashboard TEST, and refund events do not grant packs.
  if (event.type !== "NON_RENEWING_PURCHASE") return reply(200, { ignored: "event_type" });
  if (event.environment !== environment) return reply(200, { ignored: "environment" });
  if (!["APP_STORE", "PLAY_STORE"].includes(event.store)) return reply(200, { ignored: "store" });
  if (!products.has(event.product_id)) return reply(200, { ignored: "product" });
  if (![event.id, event.app_id, event.transaction_id, event.app_user_id]
    .every((value) => typeof value === "string" && value.trim().length > 0)) {
    return reply(400, { error: "Missing purchase identifiers" });
  }

  try {
    const supabase = createClient(url, key);
    const { data, error } = await supabase.rpc("grant_revenuecat_purchase", {
      p_event_id: event.id, p_app_id: event.app_id, p_store: event.store,
      p_environment: event.environment, p_transaction_id: event.transaction_id,
      p_customer_id: event.app_user_id, p_product_id: event.product_id,
    });
    if (error) throw error;
    return reply(200, data);
  } catch (error) {
    console.error("RevenueCat credit grant failed", error);
    // A non-2xx response allows RevenueCat to retry. The ledger and balance update
    // share a transaction, so a failed grant cannot leave a processed event behind.
    return reply(500, { error: "Credit grant failed; retry required" });
  }
});
