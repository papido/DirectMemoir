/// <reference path="../deno.d.ts" />

// Supabase Deno Edge Function: revenuecat-webhook
// Securely receives and validates RevenueCat in-app purchase events
// and credits the user's balance in public.profiles.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

// Credit mapping for RevenueCat in-app purchase product IDs
const PRODUCT_CREDIT_MAP: Record<string, number> = {
  // New DirectMemoir consumable products
  directmemoir_4_credits: 4,
  directmemoir_7_credits: 7,
  directmemoir_16_credits: 16,
  // Legacy mappings & fallbacks
  cinerelay_1_film: 4,
  cinerelay_5_films: 16,
  cinerelay_15_films: 50,
  default_pack: 4,
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const webhookSecret = Deno.env.get("REVENUECAT_WEBHOOK_SECRET") ?? "";

    // 1. Validate Webhook Secret if configured
    const authHeader = req.headers.get("Authorization");
    if (webhookSecret && authHeader !== `Bearer ${webhookSecret}`) {
      console.warn("Unauthorized RevenueCat webhook attempt");
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const payload = await req.json().catch(() => ({}));
    console.log(
      "Received RevenueCat webhook payload:",
      JSON.stringify(payload),
    );

    const event = payload.event || payload;
    const eventType = event.type; // e.g. "INITIAL_PURCHASE", "NON_RENEWING_PURCHASE", "RENEWAL"
    const appUserId = event.app_user_id; // Supabase user ID or RC customer ID
    const productId = event.product_id || "";

    if (!appUserId) {
      return new Response(JSON.stringify({ error: "Missing app_user_id" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Determine credits to award
    const creditsToGrant = PRODUCT_CREDIT_MAP[productId] || 1;

    // Only process relevant purchase events
    const qualifyingEvents = [
      "INITIAL_PURCHASE",
      "NON_RENEWING_PURCHASE",
      "RENEWAL",
      "TEST",
    ];

    if (eventType && !qualifyingEvents.includes(eventType)) {
      console.log(`Ignoring event type: ${eventType}`);
      return new Response(
        JSON.stringify({ message: `Ignored event ${eventType}` }),
        {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        },
      );
    }

    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    // Call PostgreSQL RPC to update user balance atomically
    const { data: newBalance, error } = await supabase.rpc(
      "grant_purchased_credits",
      {
        p_rc_customer_id: appUserId,
        p_credits: creditsToGrant,
      },
    );

    if (error) {
      console.error("Failed to grant credits via RPC:", error);
      return new Response(JSON.stringify({ error: error.message }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    console.log(
      `Granted ${creditsToGrant} credits to user ${appUserId}. New balance: ${newBalance}`,
    );

    return new Response(
      JSON.stringify({
        success: true,
        appUserId,
        creditsGranted: creditsToGrant,
        newBalance,
      }),
      {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      },
    );
  } catch (error) {
    console.error("revenuecat-webhook error:", error);
    return new Response(
      JSON.stringify({ error: (error as Error).message || "Internal error" }),
      {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      },
    );
  }
});
