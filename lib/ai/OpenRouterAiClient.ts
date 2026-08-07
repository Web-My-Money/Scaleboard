import type { ClientRepo } from "@/lib/repo";
import type { AiClient, GenerateInput, GenerateResult, StreamChunk, UsageInfo } from "./AiClient";
import {
  resolveModel,
  resolveEffort,
  resolveMaxTokens,
  DEFAULT_MODEL,
  type ModelId,
  type Effort,
} from "./defaults";
import { systemPromptFor } from "./system-prompts";
import { logUsage } from "./usage-log";
import { assertKnownModel } from "./openrouter-catalog";

/**
 * Internal Claude model IDs → OpenRouter slugs.
 *
 * This map is a convenience, NOT a source of truth: OpenRouter renames and
 * retires slugs on its own schedule. Every resolved slug is checked against
 * the live catalogue before use (see openrouter-catalog.ts), so a stale entry
 * here produces a clear error naming the real slugs instead of a 404 or a
 * silent downgrade to an older model.
 *
 * Override any of this by putting the exact slug in Settings → Default model.
 */
const OPENROUTER_MODEL_MAP: Record<string, string> = {
  "claude-opus-5": "anthropic/claude-opus-5",
  "claude-sonnet-5": "anthropic/claude-sonnet-5",
  "claude-haiku-4-5": "anthropic/claude-haiku-4.5",
  "claude-haiku-4-5-20251001": "anthropic/claude-haiku-4.5",
  "claude-opus-4-8": "anthropic/claude-opus-4.8",
  "claude-sonnet-4-6": "anthropic/claude-sonnet-4.6",
};

/** Translate an internal model id to an OpenRouter slug. Passes through if already slugged. */
export function toOpenRouterModel(id: ModelId): string {
  if (id.includes("/")) return id; // already an OpenRouter slug
  return OPENROUTER_MODEL_MAP[id] ?? `anthropic/${id}`;
}

/**
 * OpenRouter's unified reasoning parameter accepts low | medium | high only.
 * Anthropic's `xhigh` and `max` have no equivalent, so they clamp to `high`.
 */
export function toOpenRouterEffort(effort: Effort): "low" | "medium" | "high" {
  return effort === "low" || effort === "medium" ? effort : "high";
}

export interface OpenRouterDeps {
  repo: ClientRepo;
  apiKey: string;
  clientsRoot: string;
  globalDefaultModel?: string;
  baseUrl?: string;
  /** Optional OpenRouter analytics headers — your app URL + name. */
  referer?: string;
  title?: string;
}

interface OpenRouterUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  cost?: number;
  prompt_tokens_details?: { cached_tokens?: number };
  cache_discount?: number;
}

interface OpenRouterChunk {
  choices?: Array<{ delta?: { content?: string }; message?: { content?: string } }>;
  usage?: OpenRouterUsage;
  error?: { message?: string; code?: number };
}

/** A cacheable text part, in the shape OpenRouter forwards to Anthropic. */
interface TextPart {
  type: "text";
  text: string;
  cache_control?: { type: "ephemeral" };
}

export class OpenRouterAiClient implements AiClient {
  private readonly baseUrl: string;

  constructor(private readonly deps: OpenRouterDeps) {
    this.baseUrl = (deps.baseUrl ?? "https://openrouter.ai/api/v1").replace(/\/+$/, "");
  }

  async generate(input: GenerateInput): Promise<GenerateResult> {
    const { body, model, slug } = await this.assemble(input, false);
    const start = performance.now();

    const res = await fetch(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify(body),
      signal: input.signal,
    });
    if (!res.ok) throw new Error(await describeHttpError(res));

    const json = (await res.json()) as OpenRouterChunk;
    // OpenRouter can return HTTP 200 with an error object in the body.
    if (json.error?.message) throw new Error(`OpenRouter: ${json.error.message}`);

    const durationMs = performance.now() - start;
    const result: GenerateResult = {
      text: json.choices?.[0]?.message?.content ?? "",
      model,
      durationMs,
      usage: readUsage(json.usage),
    };
    void this.log(input, slug, model, result);
    return result;
  }

  async *generateStream(input: GenerateInput): AsyncIterable<StreamChunk> {
    let assembled: Assembled;
    try {
      assembled = await this.assemble(input, true);
    } catch (err) {
      yield { type: "error", error: err instanceof Error ? err.message : String(err) };
      return;
    }
    const { body, model, slug } = assembled;

    const start = performance.now();
    const accumulated: string[] = [];
    let usage: UsageInfo | undefined;

    try {
      const res = await fetch(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify(body),
        signal: input.signal,
      });
      if (!res.ok || !res.body) throw new Error(await describeHttpError(res));

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let nl = buffer.indexOf("\n");
        while (nl >= 0) {
          const line = buffer.slice(0, nl).trim();
          buffer = buffer.slice(nl + 1);
          nl = buffer.indexOf("\n");

          // OpenRouter emits ": OPENROUTER PROCESSING" comment lines as
          // keep-alives; they are not events.
          if (!line || line.startsWith(":") || !line.startsWith("data:")) continue;
          const payload = line.slice(5).trim();
          if (payload === "[DONE]") continue;

          try {
            const chunk = JSON.parse(payload) as OpenRouterChunk;
            if (chunk.error?.message) throw new Error(`OpenRouter: ${chunk.error.message}`);
            const delta = chunk.choices?.[0]?.delta?.content;
            if (delta) {
              accumulated.push(delta);
              yield { type: "delta", text: delta };
            }
            // The usage block arrives on the final chunk when we ask for it.
            if (chunk.usage) usage = readUsage(chunk.usage);
          } catch (err) {
            if (err instanceof Error && err.message.startsWith("OpenRouter:")) throw err;
            // otherwise: malformed chunk, skip
          }
        }
      }

      const result: GenerateResult = {
        text: accumulated.join(""),
        model,
        durationMs: performance.now() - start,
        usage: usage ?? readUsage(undefined),
      };
      void this.log(input, slug, model, result);
      yield { type: "done", result };
    } catch (err) {
      if (input.signal?.aborted) {
        yield { type: "error", error: "Generation cancelled." };
        return;
      }
      yield { type: "error", error: err instanceof Error ? err.message : String(err) };
    }
  }

  private log(input: GenerateInput, slug: string, model: string, result: GenerateResult) {
    return logUsage(
      { clientsRoot: this.deps.clientsRoot, clientSlug: slug },
      input.clientId,
      input.module,
      model,
      result.usage,
      result.durationMs,
    );
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = {
      Authorization: `Bearer ${this.deps.apiKey}`,
      "Content-Type": "application/json",
    };
    if (this.deps.referer) h["HTTP-Referer"] = this.deps.referer;
    if (this.deps.title) h["X-Title"] = this.deps.title;
    return h;
  }

  private async assemble(input: GenerateInput, stream: boolean): Promise<Assembled> {
    const client = await this.deps.repo.getClient(input.clientId);
    const core = await this.deps.repo.getCoreContext(input.clientId);
    const moduleContext = input.contextScope
      ? await this.deps.repo.getModuleContext(input.clientId, input.contextScope)
      : "";

    const internal = resolveModel({
      model: input.model,
      module: input.module,
      globalDefault: this.deps.globalDefaultModel ?? DEFAULT_MODEL,
    });
    const model = await assertKnownModel(toOpenRouterModel(internal), {
      baseUrl: this.baseUrl,
      apiKey: this.deps.apiKey,
    });

    // Cache breakpoints, in the Anthropic shape OpenRouter forwards. The
    // system prompt and the guidelines pack are byte-identical across calls
    // for a given (client, module); the per-call prompt goes last so it never
    // invalidates them.
    const systemParts: TextPart[] = [
      {
        type: "text",
        text: systemPromptFor(input.module, client.language),
        cache_control: { type: "ephemeral" },
      },
    ];

    const userParts: TextPart[] = [];
    if (input.guidelinesContext?.trim()) {
      userParts.push({
        type: "text",
        text: input.guidelinesContext,
        cache_control: { type: "ephemeral" },
      });
    }
    userParts.push({
      type: "text",
      text: [core.text, moduleContext, input.prompt].filter(Boolean).join("\n\n---\n\n"),
    });

    const body: Record<string, unknown> = {
      model,
      messages: [
        { role: "system", content: systemParts },
        { role: "user", content: userParts },
      ],
      max_tokens: resolveMaxTokens({ maxTokens: input.maxTokens, module: input.module }),
      // OpenRouter's unified reasoning control. Sampling params are omitted
      // deliberately — current Claude models reject temperature/top_p/top_k
      // and OpenRouter forwards them verbatim.
      reasoning: {
        effort: toOpenRouterEffort(resolveEffort({ effort: input.effort, module: input.module })),
      },
      stream,
      // Opt in to token + cost accounting on the final chunk.
      usage: { include: true },
    };

    if (input.responseSchema) {
      // Best-effort: providers that don't implement structured outputs ignore
      // this rather than failing, which is why extractJson stays in the path.
      body.response_format = {
        type: "json_schema",
        json_schema: {
          name: input.module.replace(/-/g, "_"),
          strict: true,
          schema: input.responseSchema,
        },
      };
    }

    return { body, model, slug: client.slug };
  }
}

interface Assembled {
  body: Record<string, unknown>;
  model: string;
  slug: string;
}

function readUsage(usage: OpenRouterUsage | undefined): UsageInfo {
  const cached = usage?.prompt_tokens_details?.cached_tokens ?? 0;
  return {
    // OpenRouter reports prompt_tokens inclusive of cached tokens; split them
    // so the cost columns line up with the Anthropic path.
    inputTokens: Math.max(0, (usage?.prompt_tokens ?? 0) - cached),
    outputTokens: usage?.completion_tokens ?? 0,
    cacheReadTokens: cached,
    cacheCreationTokens: 0,
    // OpenRouter bills us directly, so its figure beats any estimate.
    costUsd: typeof usage?.cost === "number" ? usage.cost : null,
  };
}

async function describeHttpError(res: Response): Promise<string> {
  const raw = await res.text().catch(() => "");
  let detail = raw;
  try {
    const parsed = JSON.parse(raw) as { error?: { message?: string } };
    detail = parsed.error?.message ?? raw;
  } catch {
    // keep the raw body
  }
  if (res.status === 401) return "OpenRouter rejected the API key. Check OPENROUTER_API_KEY.";
  if (res.status === 402) return `OpenRouter credit exhausted: ${detail}`;
  if (res.status === 429) return "OpenRouter rate limit reached. Wait a moment and try again.";
  return `OpenRouter ${res.status}: ${detail}`.trim();
}
