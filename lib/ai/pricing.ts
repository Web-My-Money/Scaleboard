/**
 * List prices in USD per million tokens, used to estimate spend when the
 * provider doesn't report an actual figure.
 *
 * OpenRouter returns a real `cost` per request, which is always preferred —
 * these numbers are the fallback for the direct Anthropic path, and they are
 * list rates, so any negotiated discount makes them an over-estimate.
 */
export interface ModelPrice {
  inputPerMTok: number;
  outputPerMTok: number;
}

const PRICES: Record<string, ModelPrice> = {
  "claude-opus-5": { inputPerMTok: 5, outputPerMTok: 25 },
  "claude-opus-4-8": { inputPerMTok: 5, outputPerMTok: 25 },
  "claude-opus-4-7": { inputPerMTok: 5, outputPerMTok: 25 },
  "claude-sonnet-5": { inputPerMTok: 3, outputPerMTok: 15 },
  "claude-sonnet-4-6": { inputPerMTok: 3, outputPerMTok: 15 },
  "claude-haiku-4-5": { inputPerMTok: 1, outputPerMTok: 5 },
  "claude-fable-5": { inputPerMTok: 10, outputPerMTok: 50 },
};

/** Cached prompt tokens bill at ~10% of the input rate. */
const CACHE_READ_MULTIPLIER = 0.1;
/** Writing to the cache costs ~25% more than a normal input token. */
const CACHE_WRITE_MULTIPLIER = 1.25;

/** Strips an `anthropic/` (or other vendor) prefix and normalises dots. */
export function canonicalModelId(model: string): string {
  const bare = model.includes("/") ? model.slice(model.lastIndexOf("/") + 1) : model;
  return bare.replace(/\./g, "-");
}

export function priceFor(model: string): ModelPrice | null {
  return PRICES[canonicalModelId(model)] ?? null;
}

export interface TokenCounts {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
}

/** Returns estimated USD, or null when the model isn't in the table. */
export function estimateCostUsd(model: string, tokens: TokenCounts): number | null {
  const price = priceFor(model);
  if (!price) return null;
  const perInputToken = price.inputPerMTok / 1_000_000;
  const perOutputToken = price.outputPerMTok / 1_000_000;
  return (
    tokens.inputTokens * perInputToken +
    tokens.cacheReadTokens * perInputToken * CACHE_READ_MULTIPLIER +
    tokens.cacheCreationTokens * perInputToken * CACHE_WRITE_MULTIPLIER +
    tokens.outputTokens * perOutputToken
  );
}

export function formatUsd(amount: number): string {
  if (amount === 0) return "$0.00";
  if (amount < 0.01) return "<$0.01";
  return `$${amount.toFixed(2)}`;
}
