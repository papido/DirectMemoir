import type { MicroSceneStory, MovieSceneBreakdown } from "../types";

export function movieAnalysisTitle(story?: MicroSceneStory | null): string {
  return story?.movie_analysis?.movie_title || story?.blueprint?.title || "";
}

export function movieAnalysisScene(
  story: MicroSceneStory | null | undefined,
  scene: number,
): MovieSceneBreakdown | null {
  const analysis = story?.movie_analysis;
  if (!analysis) return null;
  const scenes = [
    analysis.scene_1_act1,
    analysis.scene_2_act2,
    analysis.scene_3_act2 || analysis.scene_3_act3,
    analysis.scene_4_act3,
  ];
  return scenes[scene - 1] || null;
}
