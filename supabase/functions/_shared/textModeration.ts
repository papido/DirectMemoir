import {
  RegExpMatcher,
  englishDataset,
  englishRecommendedTransformers,
} from "https://esm.sh/obscenity@0.4.6";

const obscenityMatcher = new RegExpMatcher({
  ...englishDataset.build(),
  ...englishRecommendedTransformers,
});

const explicitPatterns = [
  /\b(nude|naked|nudity|topless|bottomless|undress|undressed|stripping|nsfw|porn|blowjob|handjob|orgasm)\b/i,
  /\b(grope|groping|fondle|fondling|sensual touch|sensually caress|erotic massage|sensual massage)\b/i,
];

export type TextModerationResult =
  | { passed: true }
  | { passed: false; reason: string; unavailable?: boolean };

/** Screen text before it is sent to another provider or persisted. Never fail open. */
export async function moderateText(
  text: string,
  apiKey: string,
  request: typeof fetch = fetch,
): Promise<TextModerationResult> {
  const blockedMessage = "Please revise this text to remove profanity or unsafe content.";

  if (!text.trim()) return { passed: true };
  if (obscenityMatcher.hasMatch(text) || explicitPatterns.some((pattern) => pattern.test(text))) {
    return { passed: false, reason: blockedMessage };
  }
  if (!apiKey) {
    return {
      passed: false,
      reason: "Content safety checks are temporarily unavailable. Please try again later.",
      unavailable: true,
    };
  }

  try {
    const response = await request("https://api.openai.com/v1/moderations", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ model: "omni-moderation-latest", input: text }),
      signal: AbortSignal.timeout(25000),
    });
    if (!response.ok) throw new Error("Moderation request failed");

    const result = (await response.json())?.results?.[0];
    if (typeof result?.flagged !== "boolean" || !result?.categories || !result?.category_scores) {
      throw new Error("Moderation response was invalid");
    }
    const sexualScore = Math.max(
      Number(result.category_scores.sexual) || 0,
      Number(result.category_scores["sexual/minors"]) || 0,
    );
    if (result.flagged || sexualScore >= 0.2) {
      return { passed: false, reason: blockedMessage };
    }
    return { passed: true };
  } catch (error) {
    console.warn("Text moderation unavailable:", error);
    return {
      passed: false,
      reason: "Content safety checks are temporarily unavailable. Please try again later.",
      unavailable: true,
    };
  }
}
