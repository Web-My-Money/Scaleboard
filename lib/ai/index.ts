import type { AiClient } from "./AiClient";
import { AnthropicAiClient } from "./AnthropicAiClient";
import { OpenRouterAiClient } from "./OpenRouterAiClient";
import { getClientRepo } from "@/lib/repo";
import { readAppSettings } from "@/lib/i18n/app-settings-store";

export * from "./AiClient";
export * from "./defaults";
export * from "./response-schemas";
export { extractJson } from "./json";
export { AnthropicAiClient, describeError } from "./AnthropicAiClient";
export { OpenRouterAiClient, toOpenRouterModel } from "./OpenRouterAiClient";

/** Raised when the AI provider is misconfigured — surfaced to callers as a 503. */
export class AiConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AiConfigError";
  }
}

let cached: { key: string; client: AiClient } | null = null;

/**
 * Builds the provider client from app settings, falling back to env vars.
 *
 * Settings win over env so the Settings screen actually does something — the
 * previous version read env only, which made `aiProvider` and `defaultModel`
 * dead config. The cache is keyed on the resolved config so a settings change
 * takes effect on the next request instead of requiring a restart.
 */
export async function getAiClient(): Promise<AiClient> {
  const settings = await readAppSettings().catch(() => null);

  const provider = settings?.aiProvider ?? process.env.AI_PROVIDER ?? "openrouter";
  const globalDefaultModel = settings?.defaultModel?.trim() || undefined;
  const clientsRoot = process.env.WMM_DATA_DIR ?? "./data/clients";

  const key = `${provider}:${globalDefaultModel ?? "auto"}:${clientsRoot}`;
  if (cached?.key === key) return cached.client;

  const client =
    provider === "openrouter"
      ? buildOpenRouter(clientsRoot, globalDefaultModel)
      : buildAnthropic(clientsRoot, globalDefaultModel);

  cached = { key, client };
  return client;
}

function buildAnthropic(clientsRoot: string, globalDefaultModel?: string): AiClient {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new AiConfigError("ANTHROPIC_API_KEY is required. Add it to .env.local.");
  }
  return new AnthropicAiClient({
    repo: getClientRepo(),
    apiKey,
    clientsRoot,
    globalDefaultModel,
  });
}

function buildOpenRouter(clientsRoot: string, globalDefaultModel?: string): AiClient {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    throw new AiConfigError("OPENROUTER_API_KEY is required. Add it to .env.local.");
  }
  return new OpenRouterAiClient({
    repo: getClientRepo(),
    apiKey,
    clientsRoot,
    globalDefaultModel,
    referer: process.env.OPENROUTER_REFERER ?? "http://localhost:3000",
    title: process.env.OPENROUTER_TITLE ?? "Scaleboard by Web My Money",
  });
}

/** For tests only. */
export function __resetAiForTests(): void {
  cached = null;
}
