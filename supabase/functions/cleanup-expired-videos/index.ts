// Supabase Deno Edge Function: cleanup-expired-videos
// Deletes generated master video files and scene clips from Supabase Storage
// after their 30-day lifecycle expires, freeing up cloud storage space.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    console.log("🧹 [cleanup-expired-videos] Scanning for films exceeding 30-day storage lifecycle...");

    // 1. Invoke the database cleanup function
    const { data: dbPurged, error: dbError } = await supabase.rpc("cleanup_expired_videos");

    if (dbError) {
      console.warn("RPC cleanup_expired_videos warning, falling back to direct query:", dbError);
    }

    // 2. Direct edge function fallback cleanup
    const nowIso = new Date().toISOString();
    const { data: expiredRooms, error: roomsError } = await supabase
      .from("story_rooms")
      .select("id, title, video_expires_at")
      .eq("video_expired", false)
      .lt("video_expires_at", nowIso);

    const deletedFiles: string[] = [];

    if (expiredRooms && expiredRooms.length > 0) {
      console.log(`Found ${expiredRooms.length} expired film rooms to purge.`);

      for (const room of expiredRooms) {
        const roomFolder = `rooms/${room.id}`;
        
        // List all files in the room's storage folder
        const { data: files } = await supabase.storage.from("story-media").list(roomFolder);

        if (files && files.length > 0) {
          const pathsToDelete = files.map((f: any) => `${roomFolder}/${f.name}`);
          const { error: removeErr } = await supabase.storage.from("story-media").remove(pathsToDelete);

          if (!removeErr) {
            deletedFiles.push(...pathsToDelete);
            console.log(`✅ Deleted ${pathsToDelete.length} files for room "${room.title}" (${room.id})`);
          } else {
            console.warn(`Could not delete storage files for room ${room.id}:`, removeErr);
          }
        }

        // Mark room as expired
        await supabase
          .from("story_rooms")
          .update({
            video_expired: true,
            final_video_url: null,
            master_video_url: null,
          })
          .eq("id", room.id);
      }
    }

    return new Response(
      JSON.stringify({
        success: true,
        expiredRoomsFound: expiredRooms?.length || 0,
        filesPurgedCount: deletedFiles.length + (dbPurged?.length || 0),
        timestamp: new Date().toISOString(),
      }),
      {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  } catch (err) {
    console.error("cleanup-expired-videos error:", err);
    return new Response(
      JSON.stringify({ error: (err as Error).message || "Internal server error" }),
      {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  }
});
