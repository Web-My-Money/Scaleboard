import { describe, it, expect, afterEach } from "vitest";
import { toOpenRouterModel, toOpenRouterEffort } from "../OpenRouterAiClient";
import {
  assertKnownModel,
  suggestSlugs,
  UnknownModelError,
  __resetCatalogForTests,
} from "../openrouter-catalog";
import { MODULE_DEFAULTS } from "../defaults";

describe("toOpenRouterModel", () => {
  it("maps every module's default model to an anthropic slug", () => {
    for (const config of Object.values(MODULE_DEFAULTS)) {
      expect(toOpenRouterModel(config.model)).toMatch(/^anthropic\//);
    }
  });

  it("passes through ids that already look like openrouter slugs", () => {
    expect(toOpenRouterModel("openai/gpt-4o-mini")).toBe("openai/gpt-4o-mini");
    expect(toOpenRouterModel("anthropic/claude-opus-5")).toBe("anthropic/claude-opus-5");
  });

  it("namespaces unknown bare ids rather than sending them raw", () => {
    // A bare id is never a valid OpenRouter slug, so guessing the namespace
    // gives the catalogue check something it can actually match or correct.
    expect(toOpenRouterModel("future-model-xyz")).toBe("anthropic/future-model-xyz");
  });
});

describe("toOpenRouterEffort", () => {
  it("passes through the levels OpenRouter supports", () => {
    expect(toOpenRouterEffort("low")).toBe("low");
    expect(toOpenRouterEffort("medium")).toBe("medium");
    expect(toOpenRouterEffort("high")).toBe("high");
  });

  it("clamps Anthropic-only levels to high", () => {
    expect(toOpenRouterEffort("xhigh")).toBe("high");
    expect(toOpenRouterEffort("max")).toBe("high");
  });
});

describe("suggestSlugs", () => {
  it("ranks the closest anthropic slugs first", () => {
    const available = [
      "anthropic/claude-opus-5",
      "anthropic/claude-sonnet-5",
      "openai/gpt-4o",
    ];
    expect(suggestSlugs("anthropic/claude-opus-4.9", available, 2)[0]).toBe(
      "anthropic/claude-opus-5",
    );
  });

  it("never suggests a non-anthropic model", () => {
    expect(suggestSlugs("anthropic/nope", ["openai/gpt-4o"])).toEqual([]);
  });
});

describe("assertKnownModel", () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = originalFetch;
    __resetCatalogForTests();
  });

  function stubCatalog(ids: string[]) {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ data: ids.map((id) => ({ id })) }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })) as typeof fetch;
  }

  it("returns the slug when the catalogue knows it", async () => {
    stubCatalog(["anthropic/claude-opus-5"]);
    await expect(
      assertKnownModel("anthropic/claude-opus-5", { baseUrl: "https://x/api/v1", apiKey: "k" }),
    ).resolves.toBe("anthropic/claude-opus-5");
  });

  it("throws a suggestion-bearing error for an unknown slug", async () => {
    stubCatalog(["anthropic/claude-opus-5", "anthropic/claude-sonnet-5"]);
    await expect(
      assertKnownModel("anthropic/claude-opus-9", { baseUrl: "https://x/api/v1", apiKey: "k" }),
    ).rejects.toThrow(UnknownModelError);
  });

  it("does not block a generation when the catalogue is unreachable", async () => {
    globalThis.fetch = (async () => {
      throw new Error("network down");
    }) as typeof fetch;
    await expect(
      assertKnownModel("anthropic/whatever", { baseUrl: "https://x/api/v1", apiKey: "k" }),
    ).resolves.toBe("anthropic/whatever");
  });
});
