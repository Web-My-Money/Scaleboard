import type { ContextScope } from "@/lib/repo";
import type { ModuleId, ModelId, Effort } from "./defaults";
import type { JsonSchema } from "./response-schemas";

export type { ModuleId, ModelId, Effort } from "./defaults";

export interface GenerateInput {
  clientId: string;
  module: ModuleId;
  prompt: string;
  contextScope?: ContextScope;
  model?: ModelId;
  /** Overrides the per-module default. Lower = cheaper and faster. */
  effort?: Effort;
  maxTokens?: number;
  /**
   * JSON Schema constraining the response, from `lib/ai/response-schemas`.
   * When set, the response is guaranteed-parseable JSON of that shape.
   */
  responseSchema?: JsonSchema;
  /** Pre-assembled guidelines text (app-level + client-level). Cached across calls. */
  guidelinesContext?: string;
  /** Aborts the upstream request when the browser disconnects. */
  signal?: AbortSignal;
}

export interface UsageInfo {
  inputTokens: number;
  outputTokens: number;
  /** Tokens served from the prompt cache at ~10% of input price. */
  cacheReadTokens: number;
  /** Tokens written to the cache at ~125% of input price. */
  cacheCreationTokens: number;
  /**
   * Actual USD charged, when the provider reports it (OpenRouter does).
   * Null on the direct Anthropic path, where cost is estimated from list
   * prices instead.
   */
  costUsd?: number | null;
}

export interface GenerateResult {
  text: string;
  model: ModelId;
  durationMs: number;
  usage: UsageInfo;
}

export interface StreamChunk {
  type: "delta" | "done" | "error";
  text?: string;
  error?: string;
  result?: GenerateResult;
}

export interface AiClient {
  generate(input: GenerateInput): Promise<GenerateResult>;
  generateStream(input: GenerateInput): AsyncIterable<StreamChunk>;
}

export const EMPTY_USAGE: UsageInfo = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheCreationTokens: 0,
  costUsd: null,
};
