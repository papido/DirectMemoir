// Legacy endpoint. All stitches now use orchestrate-media so the per-movie
// restitch limit and free, watermark-free final cuts are enforced in one place.
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

Deno.serve((req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  return Response.json(
    { error: "Use orchestrate-media to stitch a short movie." },
    { status: 410, headers: corsHeaders },
  );
});
