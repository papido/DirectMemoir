/// <reference path="../deno.d.ts" />

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.0";
import { deleteCrewRoomMedia } from "../_shared/r2Storage.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function response(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return response(405, { error: "Method not allowed" });

  let stage = "authorization";
  try {
    const token = req.headers.get("Authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
    if (!token) return response(401, { error: "Authentication required" });

    const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
    if (!supabaseUrl || !serviceKey || !anonKey) {
      throw new Error("Supabase service configuration is missing.");
    }

    const admin = createClient(supabaseUrl, serviceKey);
    const { data: authData, error: authError } = await admin.auth.getUser(token);
    const user = authData?.user;
    if (authError || !user) return response(401, { error: "Session expired. Sign in again." });

    const body = await req.json().catch(() => null);
    const roomId = body?.roomId;
    if (typeof roomId !== "string" || !uuidPattern.test(roomId)) {
      return response(400, { error: "Invalid crew room id." });
    }

    stage = "loading crew room";
    const { data: room, error: roomError } = await admin
      .from("story_rooms")
      .select("id, created_by")
      .eq("id", roomId)
      .maybeSingle();
    if (roomError) throw roomError;
    if (!room) return response(404, { error: "Crew room not found." });
    if (room.created_by !== user.id) {
      return response(403, { error: "Only the crew room creator can delete it." });
    }

    stage = "deleting stored media";
    const deletion = await deleteCrewRoomMedia({ roomId, creatorId: room.created_by, supabase: admin });

    // The RPC checks auth.uid() again and removes the room's database records.
    stage = "deleting crew room records";
    const caller = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
    const { data, error } = await caller.rpc("delete_room_v2", {
      p_room_id: roomId,
      p_user_id: user.id,
    });
    if (error) throw error;
    if (data?.success !== true) throw new Error("Crew room deletion was not confirmed.");

    return response(200, { success: true, ...deletion });
  } catch (error) {
    console.error(`delete-crew-room failed while ${stage}:`, error);
    return response(500, { error: `Could not finish ${stage}. Please try again.` });
  }
});
