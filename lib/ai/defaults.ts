export type ModuleId =
  | "brief-structurer"
  | "strategy"
  | "creative-request"
  | "financials"
  | "email-flows"
  | "attraction-matrix"
  | "test-lab";

export type ModelId = string;

/**
 * Effort controls how much the model thinks and how much it spends overall.
 * Cheaper tiers are genuinely strong on current models — prefer stepping down
 * over disabling thinking, which degrades JSON reliability.
 */
export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export const DEFAULT_MODEL: ModelId = "claude-sonnet-5";

/** Opus-tier: reserved for judgment-heavy strategy and money work. */
const OPUS: ModelId = "claude-opus-5";
/** Sonnet-tier: near-Opus quality on structured generation at a third of the cost. */
const SONNET: ModelId = "claude-sonnet-5";

export interface ModuleConfig {
  model: ModelId;
  effort: Effort;
  /**
   * Ceiling for thinking + response combined. Generous on purpose: adaptive
   * thinking shares this budget, and a truncated response wastes the whole call.
   */
  maxTokens: number;
}

export const MODULE_DEFAULTS: Record<ModuleId, ModuleConfig> = {
  // Pure field extraction from a pasted brief — no judgment needed.
  "brief-structurer": { model: SONNET, effort: "low", maxTokens: 8_000 },
  // The core strategic artifact; quality here compounds into every other module.
  strategy: { model: OPUS, effort: "high", maxTokens: 16_000 },
  // Long structured output, but the thinking was already done in strategy.
  "creative-request": { model: SONNET, effort: "medium", maxTokens: 16_000 },
  // Money math and viability calls — worth Opus.
  financials: { model: OPUS, effort: "high", maxTokens: 12_000 },
  "email-flows": { model: SONNET, effort: "medium", maxTokens: 16_000 },
  // Qualitative critique against a philosophy framework — judgment-heavy.
  "attraction-matrix": { model: OPUS, effort: "high", maxTokens: 8_000 },
  "test-lab": { model: SONNET, effort: "medium", maxTokens: 8_000 },
};

/** Back-compat alias — module → model only. */
export const MODULE_MODEL_DEFAULTS: Record<ModuleId, ModelId> = Object.fromEntries(
  Object.entries(MODULE_DEFAULTS).map(([k, v]) => [k, v.model]),
) as Record<ModuleId, ModelId>;

/**
 * Precedence: explicit per-call model → app-settings global override →
 * per-module default → global fallback.
 *
 * The global override sits ABOVE the module map on purpose: an operator who
 * types a model into Settings expects it to win. Leave that setting blank to
 * keep the tuned per-module defaults.
 */
export function resolveModel(input: {
  model?: ModelId;
  module: ModuleId;
  globalDefault?: ModelId;
}): ModelId {
  const global = input.globalDefault?.trim();
  return (
    input.model?.trim() ||
    (global || undefined) ||
    MODULE_DEFAULTS[input.module]?.model ||
    DEFAULT_MODEL
  );
}

export function resolveEffort(input: { effort?: Effort; module: ModuleId }): Effort {
  return input.effort ?? MODULE_DEFAULTS[input.module]?.effort ?? "high";
}

export function resolveMaxTokens(input: { maxTokens?: number; module: ModuleId }): number {
  return input.maxTokens ?? MODULE_DEFAULTS[input.module]?.maxTokens ?? 8_000;
}

/**
 * Presets offered in Settings. These are canonical Anthropic IDs; the
 * OpenRouter client maps them to slugs and validates against OpenRouter's live
 * catalogue, so an exact OpenRouter slug (`anthropic/…`) can also be typed in
 * directly and is passed through untouched.
 */
export const SELECTABLE_MODELS: ReadonlyArray<{ id: ModelId; label: string }> = [
  { id: "", label: "Auto — tuned per module (recommended)" },
  { id: "claude-opus-5", label: "Claude Opus 5 — deepest reasoning, highest cost" },
  { id: "claude-sonnet-5", label: "Claude Sonnet 5 — balanced" },
  { id: "claude-haiku-4-5", label: "Claude Haiku 4.5 — fastest, cheapest" },
];
