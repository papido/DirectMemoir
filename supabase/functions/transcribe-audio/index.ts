/// <reference path="../deno.d.ts" />

// Supabase Deno Edge Function: transcribe-audio
// Transcribes voice audio recorded by the user using OpenAI Whisper API.
// Accepts audio file URL or base64 data, or downloads from Supabase Storage.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const openAiKey = Deno.env.get("OPENAI_API_KEY") ?? "";
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    const body = await req.json().catch(() => ({}));
    const { audioUrl, storagePath, base64Audio, promptHint } = body;

    let audioBlob: Blob | null = null;

    if (storagePath) {
      const { data, error } = await supabase.storage
        .from("story-media")
        .download(storagePath);
      if (error) {
        console.warn("Storage download error:", error);
      } else {
        audioBlob = data;
      }
    }

    if (!audioBlob && audioUrl) {
      const res = await fetch(audioUrl);
      if (res.ok) {
        audioBlob = await res.blob();
      }
    }

    if (!audioBlob && base64Audio) {
      const binaryString = atob(base64Audio);
      const len = binaryString.length;
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) {
        bytes[i] = binaryString.charCodeAt(i);
      }
      audioBlob = new Blob([bytes], { type: "audio/m4a" });
    }

    if (!audioBlob) {
      return new Response(
        JSON.stringify({
          error: "Could not retrieve audio from provided source",
        }),
        {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        },
      );
    }

    // Call OpenAI Whisper API if API key is present
    if (openAiKey) {
      const formData = new FormData();
      formData.append("file", audioBlob, "recording.m4a");
      formData.append("model", "whisper-1");
      if (promptHint) {
        formData.append("prompt", promptHint);
      }

      const whisperRes = await fetch(
        "https://api.openai.com/v1/audio/transcriptions",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${openAiKey}`,
          },
          body: formData,
        },
      );

      if (whisperRes.ok) {
        const whisperData = await whisperRes.json();
        return new Response(
          JSON.stringify({ text: whisperData.text || "", success: true }),
          { headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      } else {
        const errText = await whisperRes.text();
        console.warn("Whisper API error response:", errText);
      }
    }

    // Fallback if OpenAI key is not configured or offline
    return new Response(
      JSON.stringify({
        text: "Voice note recorded.",
        success: true,
        fallback: true,
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (err: any) {
    console.error("Transcription handler error:", err);
    return new Response(
      JSON.stringify({ error: err?.message || "Transcription failed" }),
      {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      },
    );
  }
});
