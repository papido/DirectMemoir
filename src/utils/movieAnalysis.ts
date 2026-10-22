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
  const plot = story?.seed_text?.trim() || "";
  return `Create a cinematic widescreen 16:9 opening still. Always place the camera inside a physical establishment: an enclosed, built interior such as a cafe, shop, restaurant, library, office, workshop, or hotel. Choose an establishment suited to the submitted plot, with visible walls, a ceiling, and interior furnishings. Even if the plot describes outdoor events, interpret its atmosphere within an appropriate establishment; never show an outdoor setting, open landscape, street, building exterior, or abstract space. Use only this user-submitted plot to guide the setting, design, and atmosphere: ${plot}. Make it an environment-only establishing image; do not illustrate people or story actions. No humans or animals of any kind, including people, faces, bodies, silhouettes, reflections, hands, birds, insects, pets, wildlife, or creatures. Fill the frame with the setting. Do not render the movie title or any other text. No title band, black bar, banner, plaque, text panel, border, letters, logos, or watermark.`;
}

export function outroImageGenerationPrompt(
  story: MicroSceneStory | null | undefined,
): string {
  const plot = story?.seed_text?.trim() || "";
  return `Create a cinematic widescreen 16:9 landscape, text-free epilogue background inspired by this user-submitted plot: ${plot}. Use the plot only to guide the environment, atmosphere, colors, light, weather, and inanimate objects. Show a quiet environment at sunrise, with a gentle transition from shadow to warm light suggesting a thoughtful conclusion. Peaceful stillness, reflective mood, elegant film color grading. Scenery only; do not illustrate people or story actions. No humans or animals of any kind, including people, faces, bodies, silhouettes, reflections, hands, birds, insects, pets, wildlife, or creatures. Keep the center visually simple for a separate lesson text overlay. No text, letters, logos, watermarks, panels, or borders.`;
}
