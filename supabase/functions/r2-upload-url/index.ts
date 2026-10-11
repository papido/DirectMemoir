/// <reference path="../deno.d.ts" />

// Short-lived upload URLs let the app send local media directly to R2 without
// putting R2 API credentials in the client build.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.0";
import { PutObjectCommand } from "npm:@aws-sdk/client-s3";
import { getSignedUrl } from "npm:@aws-sdk/s3-request-presigner";
import { getR2BucketName, getR2Client, getR2PublicUrl, uploadToR2 } from "../_shared/r2Storage.ts";
import { moderateImage } from "../_shared/imageModeration.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const mediaKinds: Record<string, { contentType: string; extension: string }> = {
  personal_reference: { contentType: "image/jpeg", extension: "jpg" },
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
    if (!token) return Response.json({ error: "Authentication required" }, { status: 401, headers: corsHeaders });
    const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    const supabase = createClient(supabaseUrl, serviceKey);
    const { data: { user }, error: authError } = await supabase.auth.getUser(token);
    if (authError || !user) return new Response("Unauthorized", { status: 401, headers: corsHeaders });

    if (Number(req.headers.get("content-length")) > 9_000_000) {
      return Response.json({ error: "Photo is too large." }, { status: 413, headers: corsHeaders });
    }
    const { roomId, kind, imageBase64 } = await req.json();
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
    const { data: allowed, error: admissionError } = await supabase.rpc("get_moderation_access_for_user", {
      p_user_id: user.id, p_room_id: kind === "avatar" ? null : roomId,
    });
    if (admissionError || allowed !== true) {
      return Response.json({ error: "Uploads are not available for this account or crew." }, { status: 403, headers: corsHeaders });
    }

    const r2 = getR2Client();
    if (!r2 && kind !== "personal_reference") throw new Error("R2 is not configured");
    const media = mediaKinds[kind];
    const prefix = kind === "avatar" ? "profile-avatars" : kind === "reference" ? "reference-images" : kind === "frame" ? "frames" : "voice-audio";
    // Room creation uploads reference photos before its database row exists.
    // Keep those draft objects inside the authenticated user's own namespace.
    const location = kind === "avatar" ? user.id : room ? roomId : `drafts/${user.id}/${roomId}`;
    const key = `${prefix}/${location}/${crypto.randomUUID()}.${media.extension}`;
    if (kind !== "voice") {
      // Image clients must upgrade: do not issue a public PUT URL that bypasses moderation.
      if (typeof imageBase64 !== "string" || !imageBase64.length || imageBase64.length > 8_000_000 ||
          imageBase64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(imageBase64)) {
        return Response.json({ error: "Update the app and select a JPEG photo under 6 MB." }, { status: 400, headers: corsHeaders });
      }
      const bytes = Uint8Array.from(atob(imageBase64), (character) => character.charCodeAt(0));
      if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) {
        return Response.json({ error: "Please choose a valid JPEG photo." }, { status: 400, headers: corsHeaders });
      }
      try { await moderateImage(imageBase64, Deno.env.get("OPENAI_API_KEY") || ""); }
      catch (error) {
        return Response.json({ error: error instanceof Error ? error.message : "Photo safety checks are unavailable." },
          { status: 422, headers: corsHeaders });
      }
      // Recheck after the external request in case access was revoked during moderation.
      const recheck = await supabase.rpc("get_moderation_access_for_user", { p_user_id: user.id, p_room_id: kind === "avatar" ? null : roomId });
      if (recheck.error || recheck.data !== true) return Response.json({ error: "Crew access is no longer available." }, { status: 403, headers: corsHeaders });
      if (kind === "personal_reference") {
        const referencePath = `${user.id}/${roomId}/${crypto.randomUUID()}.jpg`;
        const bucket = supabase.storage.from("personal-scene-pictures");
        const uploaded = await bucket.upload(referencePath, bytes, { contentType: media.contentType, cacheControl: "0" });
        if (uploaded.error) throw uploaded.error;
        const signed = await bucket.createSignedUrl(referencePath, 3600);
        if (signed.error) throw signed.error;
        return Response.json({ publicUrl: signed.data.signedUrl, referencePath }, { headers: { ...corsHeaders, "Cache-Control": "no-store" } });
      }
      const publicUrl = await uploadToR2({ key, data: bytes, contentType: media.contentType });
      return Response.json({ publicUrl, contentType: media.contentType }, { headers: corsHeaders });
    }
    const uploadUrl = await getSignedUrl(r2!, new PutObjectCommand({
      Bucket: getR2BucketName(), Key: key, ContentType: media.contentType,
    }), { expiresIn: 300 });
    return Response.json({ uploadUrl, publicUrl: getR2PublicUrl(key), contentType: media.contentType },
      { headers: corsHeaders });
  } catch (error) {
    console.error("R2 upload URL error:", error);
    return Response.json({ error: "Could not prepare R2 upload" }, { status: 500, headers: corsHeaders });
  }
});
