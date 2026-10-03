/// <reference path="../deno.d.ts" />

// Short-lived upload URLs let the app send local media directly to R2 without
// putting R2 API credentials in the client build.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.0";
import { PutObjectCommand } from "npm:@aws-sdk/client-s3";
import { getSignedUrl } from "npm:@aws-sdk/s3-request-presigner";
import { getR2BucketName, getR2Client, getR2PublicUrl } from "../_shared/r2Storage.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const mediaKinds: Record<string, { contentType: string; extension: string }> = {
  reference: { contentType: "image/jpeg", extension: "jpg" },
  frame: { contentType: "image/jpeg", extension: "jpg" },
  voice: { contentType: "audio/m4a", extension: "m4a" },
  avatar: { contentType: "image/jpeg", extension: "jpg" },
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405, headers: corsHeaders });

  try {
    const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
    if (!token) throw new Error("Authentication required");
    const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    const supabase = createClient(supabaseUrl, serviceKey);
    const { data: { user }, error: authError } = await supabase.auth.getUser(token);
    if (authError || !user) return new Response("Unauthorized", { status: 401, headers: corsHeaders });

    const { roomId, kind } = await req.json();
    if (typeof roomId !== "string" ||
      !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(roomId) ||
      typeof kind !== "string" || !Object.hasOwn(mediaKinds, kind)) {
      return new Response("Invalid upload request", { status: 400, headers: corsHeaders });
    }
    const { data: room, error: roomError } = kind === "avatar"
      ? { data: null, error: null }
      : await supabase.from("story_rooms").select("created_by").eq("id", roomId).maybeSingle();
    if (kind === "avatar" && roomId !== user.id) {
      return new Response("Forbidden", { status: 403, headers: corsHeaders });
    }
    if (roomError || (!room && kind !== "reference" && kind !== "avatar")) {
      return new Response("Room not found", { status: 404, headers: corsHeaders });
    }
    if (room && room.created_by !== user.id) {
      const { data: member } = await supabase.from("room_members")
        .select("user_id").eq("room_id", roomId).eq("user_id", user.id).maybeSingle();
      if (!member) return new Response("Forbidden", { status: 403, headers: corsHeaders });
    }

    const r2 = getR2Client();
    if (!r2) throw new Error("R2 is not configured");
    const media = mediaKinds[kind];
    const prefix = kind === "avatar" ? "profile-avatars" : kind === "reference" ? "reference-images" : kind === "frame" ? "frames" : "voice-audio";
    // Room creation uploads reference photos before its database row exists.
    // Keep those draft objects inside the authenticated user's own namespace.
    const location = kind === "avatar" ? user.id : room ? roomId : `drafts/${user.id}/${roomId}`;
    const key = `${prefix}/${location}/${crypto.randomUUID()}.${media.extension}`;
    const uploadUrl = await getSignedUrl(r2, new PutObjectCommand({
      Bucket: getR2BucketName(), Key: key, ContentType: media.contentType,
    }), { expiresIn: 300 });
    return Response.json({ uploadUrl, publicUrl: getR2PublicUrl(key), contentType: media.contentType },
      { headers: corsHeaders });
  } catch (error) {
    console.error("R2 upload URL error:", error);
    return Response.json({ error: "Could not prepare R2 upload" }, { status: 500, headers: corsHeaders });
  }
});
