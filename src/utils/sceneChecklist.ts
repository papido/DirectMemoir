import type { MicroSceneStory, RoomMember, StoryRoom, StoryTurn, UserProfile } from "../types";
import { movieClipUrlForScene, movieSceneBlockUrl, recoverMovieSceneClip } from "./movieScenes";

export type ChecklistTurn = Pick<StoryTurn, "turn_index"> & Partial<StoryTurn>;

export function buildSceneChecklist({
  roomId, movieId, sceneCount, room, story, turns = [], members = [], currentUser, now = Date.now(),
}: {
  roomId: string;
  movieId: string;
  sceneCount: number;
  room?: Partial<StoryRoom> | null;
  story?: Partial<MicroSceneStory> | null;
  turns?: ChecklistTurn[];
  members?: RoomMember[];
  currentUser?: UserProfile | null;
  now?: number;
}) {
  const isPrimary = movieId === roomId;
  const savedScenes = story?.room_id === roomId && story.movie_id === movieId
    ? story.scene_clips || {}
    : {};
  return Array.from({ length: sceneCount }, (_, index) => {
    const sceneIndex = index + 1;
    const savedScene = savedScenes[String(sceneIndex)];
    const turn = isPrimary ? turns.find((item) => item.turn_index === sceneIndex) : undefined;
    // A saved scene is authoritative, including when its video was removed.
    const source = savedScene || turn;
    const clip = movieClipUrlForScene(source?.clip_video_url, roomId, movieId, sceneIndex) ||
      recoverMovieSceneClip(source, roomId, movieId, sceneIndex) ||
      (!savedScene && isPrimary
        ? movieSceneBlockUrl(room?.block_video_urls || [], roomId, movieId, sceneIndex)
        : null);
    const claim = room?.scene_claims?.[`${movieId}:${sceneIndex}`];
    const legacyClaimActive = isPrimary && room?.active_claim_scene_index === sceneIndex &&
      Boolean(room.active_claim_user_id) && (!room.active_claim_expires_at ||
        Date.parse(room.active_claim_expires_at) > now);
    const reservedUserId = claim?.user_id || (legacyClaimActive ? room?.active_claim_user_id : null);
    const reservedUsername = reservedUserId
      ? members.find((member) => member.user_id === reservedUserId)?.profile?.username ||
        (currentUser?.id === reservedUserId ? currentUser.username : null) ||
        claim?.username ||
        (legacyClaimActive ? room?.active_claim_username : null) || "Crew member"
      : "Unreserved";
    return {
      sceneIndex,
      isFinished: Boolean(clip) && !(isPrimary && room?.video_expired),
      reservedUserId,
      reservedUsername,
    };
  });
}
