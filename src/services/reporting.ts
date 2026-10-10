import { supabase } from "./supabase";

export const REPORT_REASONS = [
  { value: "sexual_content", label: "Nudity or sexual content" },
  { value: "violence", label: "Violence or threats" },
  { value: "harassment", label: "Bullying or harassment" },
  { value: "hate", label: "Hate or discrimination" },
  { value: "privacy", label: "Privacy or consent concern" },
  { value: "copyright", label: "Copyright or intellectual property" },
  { value: "spam", label: "Spam or scam" },
  { value: "other", label: "Something else" },
] as const;

export interface ReportTarget {
  roomId: string;
  type: "member" | "scene" | "photo" | "video" | "room";
  label: string;
  movieId?: string;
  sceneIndex?: number;
  userId?: string;
  photoSlot?: "intro" | "outro" | "reference";
}

export interface ContentReport {
  id: string;
  reporter_id: string;
  room_id: string;
  movie_id: string | null;
  scene_index: number | null;
  target_type: ReportTarget["type"];
  target_user_id: string | null;
  reason: string;
  details: string;
  status: "new" | "reviewing" | "actioned" | "dismissed";
  created_at: string;
  reviewed_at: string | null;
  review_notes: string;
  last_action: string | null;
  evidence: {
    room_title: string;
    profile?: { username?: string; avatar_url?: string } | null;
    scene?: Record<string, any> | null;
    movie?: Record<string, any> | null;
    media?: string | string[] | null;
  };
}

export type ReviewAction = "review" | "dismiss" | "resolve" | "restrict_room" | "restore_room" | "suspend_user" | "restore_user" | "remove_media";

export async function submitReport(target: ReportTarget, reason: string, details: string): Promise<string> {
  const { data, error } = await supabase.rpc("submit_content_report", {
    p_room_id: target.roomId,
    p_target_type: target.type,
    p_reason: reason,
    p_details: details.trim(),
    p_movie_id: target.movieId ?? null,
    p_scene_index: target.sceneIndex ?? null,
    p_target_user_id: target.userId ?? null,
    p_photo_slot: target.photoSlot ?? null,
  });
  if (error) throw error;
  if (typeof data !== "string") throw new Error("The report could not be submitted. Please try again.");
  return data;
}

export function reportErrorMessage(error: unknown): string {
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string") {
    return error.message;
  }
  return "Please check your connection and try again.";
}
