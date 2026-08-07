import fs from "node:fs/promises";
import path from "node:path";
import type { ModuleId } from "./defaults";
import { estimateCostUsd } from "./pricing";

/**
 * Reads the per-client `.usage.jsonl` written by every generation.
 *
 * The log has always been written and never read — there was no way to see
 * what a client's generations cost, which made the model and effort choices
 * unfalsifiable. This turns it into a summary the Settings page can show.
 */

export interface UsageRow {
  ts: string;
  clientId: string;
  module: ModuleId;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheCreationTokens?: number;
  costUsd?: number | null;
  durationMs: number;
}

export interface ModuleUsage {
  module: string;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  costUsd: number;
  /** True when at least one row's cost came from the provider, not our table. */
  hasReportedCost: boolean;
}

export interface UsageSummary {
  totalCalls: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCacheReadTokens: number;
  totalCostUsd: number;
  /** Share of prompt tokens served from cache, 0–1. */
  cacheHitRate: number;
  byModule: ModuleUsage[];
  models: string[];
  lastCallAt: string | null;
  /** Rows that couldn't be parsed — a corrupt log shouldn't hide the rest. */
  skippedLines: number;
}

const EMPTY: UsageSummary = {
  totalCalls: 0,
  totalInputTokens: 0,
  totalOutputTokens: 0,
  totalCacheReadTokens: 0,
  totalCostUsd: 0,
  cacheHitRate: 0,
  byModule: [],
  models: [],
  lastCallAt: null,
  skippedLines: 0,
};

export function summarizeRows(rows: UsageRow[], skippedLines = 0): UsageSummary {
  if (rows.length === 0) return { ...EMPTY, skippedLines };

  const byModule = new Map<string, ModuleUsage>();
  const models = new Set<string>();
  let lastCallAt: string | null = null;

  for (const row of rows) {
    const cacheRead = row.cacheReadTokens ?? 0;
    const cacheCreation = row.cacheCreationTokens ?? 0;
    models.add(row.model);
    if (!lastCallAt || row.ts > lastCallAt) lastCallAt = row.ts;

    const reported = typeof row.costUsd === "number" && Number.isFinite(row.costUsd);
    const cost = reported
      ? (row.costUsd as number)
      : (estimateCostUsd(row.model, {
          inputTokens: row.inputTokens,
          outputTokens: row.outputTokens,
          cacheReadTokens: cacheRead,
          cacheCreationTokens: cacheCreation,
        }) ?? 0);

    const entry = byModule.get(row.module) ?? {
      module: row.module,
      calls: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      costUsd: 0,
      hasReportedCost: false,
    };
    entry.calls += 1;
    entry.inputTokens += row.inputTokens;
    entry.outputTokens += row.outputTokens;
    entry.cacheReadTokens += cacheRead;
    entry.costUsd += cost;
    entry.hasReportedCost ||= reported;
    byModule.set(row.module, entry);
  }

  const modules = [...byModule.values()].sort((a, b) => b.costUsd - a.costUsd);
  const totalInputTokens = modules.reduce((n, m) => n + m.inputTokens, 0);
  const totalCacheReadTokens = modules.reduce((n, m) => n + m.cacheReadTokens, 0);
  const promptTokens = totalInputTokens + totalCacheReadTokens;

  return {
    totalCalls: rows.length,
    totalInputTokens,
    totalOutputTokens: modules.reduce((n, m) => n + m.outputTokens, 0),
    totalCacheReadTokens,
    totalCostUsd: modules.reduce((n, m) => n + m.costUsd, 0),
    cacheHitRate: promptTokens > 0 ? totalCacheReadTokens / promptTokens : 0,
    byModule: modules,
    models: [...models].sort(),
    lastCallAt,
    skippedLines,
  };
}

/** Reads and summarises a client's usage log. Missing log → empty summary. */
export async function readUsageSummary(
  clientsRoot: string,
  clientSlug: string,
): Promise<UsageSummary> {
  const file = path.join(path.resolve(clientsRoot), clientSlug, ".usage.jsonl");

  let raw: string;
  try {
    raw = await fs.readFile(file, "utf8");
  } catch {
    return EMPTY; // no generations yet
  }

  const rows: UsageRow[] = [];
  let skipped = 0;
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed) as UsageRow;
      if (typeof parsed.model === "string" && typeof parsed.module === "string") rows.push(parsed);
      else skipped += 1;
    } catch {
      // A crash mid-append can leave a partial final line; don't let it
      // discard the whole history.
      skipped += 1;
    }
  }
  return summarizeRows(rows, skipped);
}
