import {
  RegExpMatcher,
  englishDataset,
  englishRecommendedTransformers,
} from 'obscenity';

// Initialize Obscenity matcher with recommended english transformers and leetspeak resolver
const obscenityMatcher = new RegExpMatcher({
  ...englishDataset.build(),
  ...englishRecommendedTransformers,
});

const CUSTOM_EXPLICIT_PATTERNS = [
  /\b(nude|naked|nudity|topless|bottomless|undress|undressed|stripping|nsfw|porn|blowjob|handjob|orgasm)\b/i,
  /\b(grope|groping|fondle|fondling|sensual touch|sensually caress|erotic massage|sensual massage)\b/i,
];

/**
 * Layer 1 Client-Side Obscenity & Profanity Filter
 * Provides immediate feedback right when user taps "Render Scene"
 */
export function checkPromptObscenityLocal(text: string): {
  passed: boolean;
  reason?: string;
} {
  if (!text || !text.trim()) return { passed: true };

  if (obscenityMatcher.hasMatch(text)) {
    return {
      passed: false,
      reason: 'Your prompt contains profanity, vulgarity, or prohibited explicit language.',
    };
  }

  for (const pattern of CUSTOM_EXPLICIT_PATTERNS) {
    if (pattern.test(text)) {
      return {
        passed: false,
        reason: 'Your prompt contains prohibited sexually suggestive or explicit terms.',
      };
    }
  }

  return { passed: true };
}
