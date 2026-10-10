/// <reference path="../deno.d.ts" />
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.0";
import { deleteCrewRoomMedia } from "../_shared/r2Storage.ts";
import { cachePurgeConfig, purgeCrewMediaCache } from "../_shared/mediaCachePurge.ts";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const reply = (status: number, body: unknown) => Response.json(body, { status, headers: cors });
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply(405, { error: "Method not allowed" });
  let stage = "authorizing removal";
  try {
    const token = req.headers.get("Authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
    if (!token) return reply(401, { error: "Sign in again." });
    const url = Deno.env.get("SUPABASE_URL")!;
    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const auth = await admin.auth.getUser(token);
    if (auth.error || !auth.data.user) return reply(401, { error: "Sign in again." });
    const caller = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
    const access = await caller.rpc("get_report_admin_access");
    if (access.error || access.data !== true) return reply(403, { error: "Admin access required." });
    const { reportId, notes } = await req.json();
    if (typeof reportId !== "string" || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(reportId) ||
        typeof notes !== "string" || notes.trim().length < 3 || notes.length > 2000) {
      return reply(400, { error: "Select a report and add review notes." });
    }
    // Never accept client-provided room IDs, keys or URLs as deletion targets.
    const begin = await caller.rpc("begin_report_media_removal", { p_report_id: reportId, p_notes: notes });
    if (begin.error || typeof begin.data !== "string") throw new Error("Could not restrict crew and record removal.");
    stage = "checking Cloudflare cache purge configuration";
    const config = cachePurgeConfig();
    const room = await admin.from("story_rooms").select("created_by").eq("id", begin.data).single();
    if (room.error || !room.data?.created_by) throw new Error("Could not identify crew-owned draft media.");
    stage = "removing stored crew media";
    const deletion = await deleteCrewRoomMedia({ roomId: begin.data, creatorId: room.data.created_by, supabase: admin });
    stage = "purging cached crew media";
    await purgeCrewMediaCache(begin.data, room.data.created_by, config);
    stage = "recording completed removal";
    const finish = await admin.rpc("finish_report_media_removal", { p_room_id: begin.data });
    if (finish.error) throw finish.error;
    return reply(200, { success: true, ...deletion });
  } catch (error) {
    console.error(`Reported media removal failed while ${stage}:`, error);
    return reply(500, { error: `Could not finish ${stage}. The crew stays restricted; retry removal.` });
  }
});
