/** Reduce Friend-Scene text to one visible speaker and add filming direction. */
export async function expandFriendScenePrompt(
  key: string,
  userPrompt: string,
  introImageUrl: string,
  request: typeof fetch = fetch,
): Promise<string> {
  if (!userPrompt.trim()) throw new Error("Write a scene prompt or fill hints first.");
  if (!introImageUrl.startsWith("https://")) throw new Error("Friend-Scene needs its intro photo.");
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
            properties: {
              scene: { type: "string" },
              camera: { type: "string" },
              lighting: { type: "string" },
              ambience: { type: "string" },
            },
            required: ["scene", "camera", "lighting", "ambience"],
          },
        },
      },
      messages: [
        { role: "system", content: "You are adapting a scene prompt for a single continuous 5-second video. Return a concise rewritten scene plus camera, lighting, and nonverbal ambience directions. The source may mention a group because it describes the whole story. In the rewritten scene, choose only the single named person who speaks; remove every other character and all group references. Include exactly one short spoken sentence from that person if the source has dialogue. Do not add characters, actions, dialogue, narration, or story facts. Preserve the chosen speaker's name, appearance, action, and dialogue meaning. The supplied intro photo defines the exact interior location for this video; adapt the scene to happen inside that same room and preserve its layout, furnishings, colors, and lighting. Do not move to a different location or show an exterior. Set the camera direction to a front-facing, eye-level shot with that person's face toward the lens. Show exactly one person, with no crowds or background people." },
        { role: "user", content: [
          { type: "text", text: `Scene instructions to preserve verbatim:\n${userPrompt}` },
          { type: "image_url", image_url: { url: introImageUrl } },
        ] },
      ],
    }),
  });
  if (!response.ok) throw new Error(`Scene prompt expansion failed (${response.status})`);
  const result = await response.json();
  const directions = JSON.parse(result.choices?.[0]?.message?.content || "null");
  if (!directions || ["scene", "camera", "lighting", "ambience"].some((field) => typeof directions[field] !== "string")) {
    throw new Error("Scene prompt expansion returned invalid filming direction");
  }
  return [
    "Use the supplied intro photo as the exact first frame and location reference. Continue inside that same room for the entire single, continuous 5-second shot: preserve its walls, layout, furnishings, colors, and lighting. Do not cut, transition, or move to another place or an exterior. Show exactly one person in that room; keep everyone else offscreen and show no crowds, bystanders, reflections, or background people. Use a front-facing, eye-level medium close-up, with the camera directly in front of the person and their face and torso turned toward the lens. Keep the person centered. Do not substitute, rename, or add characters. Show one simple action beat with readable motion; avoid multi-step action.",
    `Optional filming direction: Camera: ${directions.camera}. Lighting: ${directions.lighting}. Nonverbal ambience: ${directions.ambience}.`,
    `Solo scene instructions:\n${directions.scene}`,
    "Depict only the featured person from the solo scene instructions, acting inside the exact room shown in the intro photo. If the room starts empty, bring the person into frame without changing location. Render that person's single spoken sentence in natural English, translating if needed while preserving its meaning. No other person may be visible or speak. Do not add dialogue or narration. No forced ending pose.",
  ].join("\n\n");
}
