import { describe, it, expect } from "vitest";
import { summarizeRows, type UsageRow } from "../usage-summary";
import { estimateCostUsd, canonicalModelId, formatUsd } from "../pricing";

function row(over: Partial<UsageRow> = {}): UsageRow {
  return {
    ts: "2026-08-07T10:00:00.000Z",
    clientId: "c1",
    module: "strategy",
    model: "claude-sonnet-5",
    inputTokens: 1_000,
    outputTokens: 1_000,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
    costUsd: null,
    durationMs: 1_000,
    ...over,
  } as UsageRow;
}

describe("summarizeRows", () => {
  it("returns an empty summary for no rows", () => {
    const s = summarizeRows([]);
    expect(s.totalCalls).toBe(0);
    expect(s.totalCostUsd).toBe(0);
    expect(s.byModule).toEqual([]);
  });

  it("aggregates per module and sorts by spend", () => {
    const s = summarizeRows([
      row({ module: "strategy", outputTokens: 10_000 }),
      row({ module: "test-lab", outputTokens: 100 }),
      row({ module: "strategy", outputTokens: 10_000 }),
    ]);
    expect(s.totalCalls).toBe(3);
    expect(s.byModule[0]?.module).toBe("strategy");
    expect(s.byModule[0]?.calls).toBe(2);
  });

  it("prefers a provider-reported cost over the estimate", () => {
    const s = summarizeRows([row({ costUsd: 0.42, outputTokens: 1_000_000 })]);
    // The estimate for 1M Sonnet output tokens would be $15, not $0.42.
    expect(s.totalCostUsd).toBeCloseTo(0.42, 5);
    expect(s.byModule[0]?.hasReportedCost).toBe(true);
  });

  it("falls back to the estimate when no cost is reported", () => {
    const s = summarizeRows([row({ inputTokens: 1_000_000, outputTokens: 0 })]);
    expect(s.totalCostUsd).toBeCloseTo(3, 5); // Sonnet 5 input: $3/MTok
    expect(s.byModule[0]?.hasReportedCost).toBe(false);
  });

  it("computes cache hit rate over prompt tokens only", () => {
    const s = summarizeRows([row({ inputTokens: 250, cacheReadTokens: 750 })]);
    expect(s.cacheHitRate).toBeCloseTo(0.75, 5);
  });

  it("reports zero hit rate rather than dividing by zero", () => {
    expect(summarizeRows([row({ inputTokens: 0, cacheReadTokens: 0 })]).cacheHitRate).toBe(0);
  });

  it("tracks the most recent call and the models used", () => {
    const s = summarizeRows([
      row({ ts: "2026-08-01T00:00:00.000Z", model: "claude-sonnet-5" }),
      row({ ts: "2026-08-09T00:00:00.000Z", model: "claude-opus-5" }),
    ]);
    expect(s.lastCallAt).toBe("2026-08-09T00:00:00.000Z");
    expect(s.models).toEqual(["claude-opus-5", "claude-sonnet-5"]);
  });

  it("tolerates rows written before cache fields existed", () => {
    const legacy = { ...row() } as Partial<UsageRow>;
    delete legacy.cacheReadTokens;
    delete legacy.cacheCreationTokens;
    expect(() => summarizeRows([legacy as UsageRow])).not.toThrow();
  });
});

describe("pricing", () => {
  it("strips the OpenRouter vendor prefix and normalises dots", () => {
    expect(canonicalModelId("anthropic/claude-haiku-4.5")).toBe("claude-haiku-4-5");
    expect(canonicalModelId("claude-opus-5")).toBe("claude-opus-5");
  });

  it("prices an OpenRouter slug the same as the bare id", () => {
    const tokens = { inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0 };
    expect(estimateCostUsd("anthropic/claude-opus-5", tokens)).toBe(
      estimateCostUsd("claude-opus-5", tokens),
    );
  });

  it("charges cache reads at a tenth of the input rate", () => {
    const base = { inputTokens: 0, outputTokens: 0, cacheCreationTokens: 0 };
    const cached = estimateCostUsd("claude-sonnet-5", { ...base, cacheReadTokens: 1_000_000 });
    expect(cached).toBeCloseTo(0.3, 5); // $3/MTok * 0.1
  });

  it("returns null for an unknown model instead of guessing", () => {
    expect(
      estimateCostUsd("some/unknown-model", {
        inputTokens: 1,
        outputTokens: 1,
        cacheReadTokens: 0,
        cacheCreationTokens: 0,
      }),
    ).toBeNull();
  });

  it("formats small amounts without rounding them to zero", () => {
    expect(formatUsd(0)).toBe("$0.00");
    expect(formatUsd(0.004)).toBe("<$0.01");
    expect(formatUsd(12.345)).toBe("$12.35");
  });
});
