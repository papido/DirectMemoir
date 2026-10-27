export interface SavedSoloScene {
  id: string;
  user_id: string;
  title: string;
  prompt: string;
  style: string;
  dialogue_language: string;
  picture_path: string | null;
  generation_request_id: string | null;
  created_at: string;
}

/** Rebuild render inputs from the saved scene; device payloads are not authoritative. */
export function soloSceneRenderInput(scene: SavedSoloScene) {
  return {
    roomId: scene.id,
    movieId: scene.id,
    blockIndex: 1,
    turnIndex: 1,
    isFinal: false,
    room: {
      id: scene.id,
      created_by: scene.user_id,
      title: scene.title,
      genre: scene.style,
      is_solo: true,
      scene_count: 1,
      movie_id: scene.id,
      target_scene_index: 1,
      project_type: "micro_scene",
      story_seed: scene.prompt,
    },
    turns: [
      {
        id: "turn_solo",
        room_id: scene.id,
        user_id: scene.user_id,
        turn_index: 1,
        scene_text: scene.prompt,
        generation_mode: scene.picture_path
          ? "image_to_video"
          : "text_to_video",
        ...(scene.picture_path
          ? { reference_picture_path: scene.picture_path }
          : {}),
      },
    ],
  };
}

export function soloVideoPrompt(scene: SavedSoloScene) {
  const moods: Record<string, string> = {
    Cinematic:
      "Cinematic lighting, rich detail, and natural, fluid camera movement.",
    Natural:
      "Photorealistic, natural lighting and lifelike motion. Avoid exaggerated effects.",
    Dreamy:
      "Dreamlike atmosphere, soft light, gentle motion, and an imaginative visual mood.",
    Animation:
      "Expressive animated film style with cohesive character design and smooth animation.",
  };
  return [
    scene.picture_path
      ? "Animate the supplied original picture. Preserve its subjects and recognizable identities. Use the scene direction to guide their motion, camera movement, and setting."
      : "Create the scene from the direction below, with original fictional subjects where needed.",
    `Scene direction: ${scene.prompt}`,
    `Visual style: ${moods[scene.style] || moods.Cinematic}`,
    `Dialogue language: ${scene.dialogue_language || "English"}. Any spoken dialogue must use this language only. Do not use another language. Do not add narration or voiceover.`,
    "Render exactly one continuous five-second scene with one clear action. No cuts, montage, intro, outro, or on-screen text.",
  ].join("\n");
}
