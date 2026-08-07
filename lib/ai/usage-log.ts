import path from "node:path";
import { appendJsonLine } from "@/lib/repo/atomic-write";
import type { ModelId, ModuleId } from "./defaults";
import type { UsageInfo } from "./AiClient";

export interface UsageRecord {
  ts: string;
  clientId: string;
  module: ModuleId;
  model: ModelId;
  inputTokens: number;
  outputTokens: number;
  /** Cached prompt tokens, billed at ~10% of the input rate. */
  cacheReadTokens: number;
  cacheCreationTokens: number;
  /** Provider-reported USD, when available. */
  costUsd: number | null;
  durationMs: number;
}

export interface UsageLogTarget {
  clientsRoot: string;
  clientSlug: string;
}

export async function logUsage(
  target: UsageLogTarget,
  clientId: string,
  module: ModuleId,
  model: ModelId,
  usage: UsageInfo,
  durationMs: number,
): Promise<void> {
  const file = path.join(path.resolve(target.clientsRoot), target.clientSlug, ".usage.jsonl");
  const record: UsageRecord = {
    ts: new Date().toISOString(),
    clientId,
    module,
    model,
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    cacheReadTokens: usage.cacheReadTokens,
    cacheCreationTokens: usage.cacheCreationTokens,
    costUsd: usage.costUsd ?? null,
    durationMs,
  };
  // Never let telemetry break a generation the user already paid for.
  await appendJsonLine(file, record).catch(() => undefined);
}
