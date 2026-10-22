/** The same setting instructions drive the intro still and every scene. */
function introSettingPrompt(plot: string): string {
  return `Always place the camera inside a physical establishment: an enclosed, built interior such as a cafe, shop, restaurant, library, office, workshop, or hotel. Choose an establishment suited to the submitted plot, with visible walls, a ceiling, and interior furnishings. Even if the plot describes outdoor events, interpret its atmosphere within an appropriate establishment; never show an outdoor setting, open landscape, street, building exterior, or abstract space. Use only this user-submitted plot to guide the setting, design, and atmosphere: ${plot}.`;
}

export function introImagePrompt(plot: string) {
  return `Create a cinematic widescreen 16:9 opening still. ${introSettingPrompt(plot)} Make it an environment-only establishing image; do not illustrate people or story actions. No humans or animals of any kind, including people, faces, bodies, silhouettes, reflections, hands, birds, insects, pets, wildlife, or creatures. Fill the frame with the setting. Do not render the movie title or any other text. No title band, black bar, banner, plaque, text panel, border, letters, logos, or watermark.`;
}

export function sceneBackgroundLock(plot: string): string {
  return [
    "LOCKED BACKGROUND — use the establishment from the intro picture prompt:",
    introSettingPrompt(plot),
    "Keep that same single establishment in every scene. Do not choose another location or redesign it. Lock its architecture, room layout, furniture positions, fixed props, materials, colors, time of day, weather, lighting direction, intensity, and color grade. Within these background instructions, change only the camera directive: camera position, angle, lens, framing, and movement may vary. Stage the current scene's action in this setting, adapting any conflicting location or lighting directions to this locked background. The user's picture supplies character identity only; replace its background with this establishment. Never preserve the user's photo background or show an intro/person collage.",
  ].join("\n");
}

/** Reduce scene text to one visible speaker; only camera direction may vary the setting. */
export async function expandFriendScenePrompt(
  key: string,
  userPrompt: string,
  backgroundLock: string,
  request: typeof fetch = fetch,
): Promise<string> {
  if (!userPrompt.trim()) throw new Error("Write a scene prompt or fill hints first.");
  if (!backgroundLock.trim()) throw new Error("The movie's intro setting is unavailable.");
  const response = await request("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "gpt-5.6-luna",
      response_format: {
        type: "json_schema",
        json_schema: {
          name: "friend_scene_direction", strict: true,
          schema: {
            type: "object", additionalProperties: false,
            properties: { scene: { type: "string" }, camera: { type: "string" } },
            required: ["scene", "camera"],
          },
        },
      },
      messages: [
        { role: "system", content: "Adapt a scene prompt for a single continuous 5-second video. Return a concise rewritten scene and a camera directive. Choose only the single named person who speaks; remove every other character and all group references. Preserve that speaker's name, one simple action, and dialogue meaning. Render exactly one short spoken sentence in natural English if the source has dialogue. Do not add actions, dialogue, narration, or story facts. Stage the action in the supplied locked background, overriding any conflicting location or lighting in the scene instructions. Preserve all background details verbatim; do not invent lighting, ambience, weather, decor, or props. Change only the camera directive relative to the intro framing. Choose one camera angle, framing, or movement suited to the action. Show exactly one person, with no crowds or background people." },
        { role: "user", content: `${backgroundLock}\n\nScene instructions:\n${userPrompt}` },
      ],
    }),
  });
  if (!response.ok) throw new Error(`Scene prompt expansion failed (${response.status})`);
  const result = await response.json();
  const directions = JSON.parse(result.choices?.[0]?.message?.content || "null");
  if (!directions || ["scene", "camera"].some((field) => typeof directions[field] !== "string" || !directions[field].trim())) {
    throw new Error("Scene prompt expansion returned invalid filming direction");
  }
  return [
    "Use the supplied user's picture for the featured person's identity only: preserve their recognizable face, hairstyle, skin tone, and clothing. Generate a new scene in the locked setting; integrate the person naturally with one clear physical action and visible movement. Show exactly one person, with no crowds, bystanders, reflections, or background people. Use one continuous 5-second shot without cuts or a forced ending pose.",
    `Camera directive: ${directions.camera}`,
    `Solo scene instructions:\n${directions.scene}`,
    "Render the featured person's single spoken sentence in natural English. No other person may be visible or speak. Do not add dialogue or narration.",
    backgroundLock,
  ].join("\n\n");
}
