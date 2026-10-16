import type { MicroSceneStory, MovieSceneBreakdown } from "../types";

export function movieAnalysisTitle(story?: MicroSceneStory | null): string {
  return story?.movie_analysis?.movie_title || story?.blueprint?.title || "";
}

export function movieIntroTitle(story?: MicroSceneStory | null): string {
  return story?.movie_analysis?.intro_title?.trim() || movieAnalysisTitle(story);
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

export function introImageGenerationPrompt(
  story: MicroSceneStory | null | undefined,
): string {
  const hook = story?.movie_analysis?.intro_hook?.trim() || "";
  const plot = story?.seed_text?.trim() || "";
  return `Create a cinematic widescreen 16:9 opening still. Show a richly detailed setting suited to the story, indoors or outdoors as the plot calls for. Use this plot and intro hook to guide the setting, design, and atmosphere: ${plot}. ${hook ? `Intro hook: ${hook}.` : ""} Make it an environment-only establishing image; do not illustrate people or story actions. No humans or animals of any kind, including people, faces, bodies, silhouettes, reflections, hands, birds, insects, pets, wildlife, or creatures. Fill the frame with the setting. Do not render the movie title or any other text. No title band, black bar, banner, plaque, text panel, border, letters, logos, or watermark.`;
}

export function outroImageGenerationPrompt(
  story: MicroSceneStory | null | undefined,
): string {
  const moral =
    story?.movie_analysis?.outro_moral?.trim() ||
    story?.epilogue?.trim() ||
    "Every choice shapes the ending.";
  return `Create a cinematic widescreen 16:9 landscape, text-free epilogue background for a short film. Reflect this story lesson only through scenery, calm color, light, weather, and inanimate objects: ${moral}. Show a quiet environment at sunrise, with a gentle transition from shadow to warm light suggesting a thoughtful conclusion. Peaceful stillness, reflective mood, elegant film color grading. Scenery only; no humans or animals of any kind, including people, faces, bodies, silhouettes, reflections, hands, birds, insects, pets, wildlife, or creatures. Do not depict story events or action. Keep the center visually simple for a separate text overlay. No text, letters, logos, watermarks, panels, or borders.`;
}
