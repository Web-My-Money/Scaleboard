import { describe, it, expect } from "vitest";
import {
  resolveModel,
  resolveEffort,
  resolveMaxTokens,
  DEFAULT_MODEL,
  MODULE_DEFAULTS,
  MODULE_MODEL_DEFAULTS,
} from "../defaults";

describe("resolveModel", () => {
  it("respects an explicit per-call override above everything else", () => {
    expect(
      resolveModel({ model: "claude-haiku-4-5", module: "strategy", globalDefault: "claude-opus-5" }),
    ).toBe("claude-haiku-4-5");
  });

  it("falls back to the module default when nothing is set", () => {
    expect(resolveModel({ module: "attraction-matrix" })).toBe(
      MODULE_MODEL_DEFAULTS["attraction-matrix"],
    );
  });

  it("lets the global default win over the module default", () => {
    // An operator who types a model into Settings expects it to be used;
    // previously the module map shadowed it and the setting did nothing.
    expect(resolveModel({ module: "strategy", globalDefault: "anthropic/custom" })).toBe(
      "anthropic/custom",
    );
  });

  it("treats a blank global default as 'auto'", () => {
    expect(resolveModel({ module: "strategy", globalDefault: "   " })).toBe(
      MODULE_DEFAULTS.strategy.model,
    );
  });

  it("defaults to the current Sonnet generation", () => {
    expect(DEFAULT_MODEL).toBe("claude-sonnet-5");
  });

  it("points every module at a current-generation model", () => {
    for (const [module, config] of Object.entries(MODULE_DEFAULTS)) {
      expect(config.model, `${module} should not use a retired model`).toMatch(/-5$|-4-5$/);
    }
  });
});

describe("resolveEffort", () => {
  it("uses the per-module effort by default", () => {
    expect(resolveEffort({ module: "brief-structurer" })).toBe("low");
    expect(resolveEffort({ module: "strategy" })).toBe("high");
  });

  it("respects an explicit override", () => {
    expect(resolveEffort({ module: "strategy", effort: "low" })).toBe("low");
  });
});

describe("resolveMaxTokens", () => {
  it("gives every module room for thinking plus output", () => {
    for (const module of Object.keys(MODULE_DEFAULTS)) {
      expect(resolveMaxTokens({ module: module as keyof typeof MODULE_DEFAULTS })).toBeGreaterThanOrEqual(
        8_000,
      );
    }
  });

  it("respects an explicit override", () => {
    expect(resolveMaxTokens({ module: "strategy", maxTokens: 1_234 })).toBe(1_234);
  });
});
