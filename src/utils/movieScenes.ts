import type { ProjectType } from "../types";

/** Existing movies keep their original three scenes when no snapshot exists. */
export function movieSceneCount(
  projectType: ProjectType | undefined,
  sceneCount?: number | null,
): number {
  if (projectType !== "friends_highlights") return 3;
  return Number.isInteger(sceneCount) && sceneCount! >= 1 && sceneCount! <= 6
    ? sceneCount!
    : 3;
}
