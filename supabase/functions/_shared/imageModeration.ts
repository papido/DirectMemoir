// Only publish the exact bytes that were checked. Never fail open.
export async function moderateImage(base64: string, apiKey: string, request = fetch): Promise<void> {
  if (!apiKey) throw new Error("Photo safety checks are unavailable. Please try again later.");
  const response = await request("https://api.openai.com/v1/moderations", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: "omni-moderation-latest", input: [
      { type: "image_url", image_url: { url: `data:image/jpeg;base64,${base64}` } },
    ] }),
    signal: AbortSignal.timeout(25000),
  });
  if (!response.ok) throw new Error("Photo safety checks are unavailable. Please try again later.");
  const result = (await response.json())?.results?.[0];
  if (typeof result?.flagged !== "boolean" || !result?.categories || !result?.category_scores ||
      typeof result.categories.sexual !== "boolean" ||
      typeof result.category_scores.sexual !== "number" ||
      !Number.isFinite(result.category_scores.sexual) || result.category_scores.sexual < 0 || result.category_scores.sexual > 1) {
    throw new Error("Photo safety checks are unavailable. Please try again later.");
  }
  if (result.flagged || Object.values(result.categories).some((flag) => flag === true) ||
      result.category_scores.sexual >= 0.2) {
    throw new Error("This photo cannot be shared because it may contain inappropriate content. Choose another photo.");
  }
}
