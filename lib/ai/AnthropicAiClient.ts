import Anthropic from "@anthropic-ai/sdk";
import type { ClientRepo } from "@/lib/repo";
import type { AiClient, GenerateInput, GenerateResult, StreamChunk } from "./AiClient";
import { EMPTY_USAGE } from "./AiClient";
import { resolveModel, resolveEffort, resolveMaxTokens, DEFAULT_MODEL } from "./defaults";
import { systemPromptFor } from "./system-prompts";
import { logUsage } from "./usage-log";

export interface AnthropicAiClientDeps {
  repo: ClientRepo;
  apiKey: string;
  clientsRoot: string;
  globalDefaultModel?: string;
}

export class AnthropicAiClient implements AiClient {
  private readonly anthropic: Anthropic;

  constructor(private readonly deps: AnthropicAiClientDeps) {
    this.anthropic = new Anthropic({ apiKey: deps.apiKey });
  }

  async generate(input: GenerateInput): Promise<GenerateResult> {
    const req = await this.assemble(input);
    const start = performance.now();

    // Streamed even though callers want the whole message: non-streaming
    // requests time out at the HTTP layer well below our max_tokens ceiling.
    let response: Anthropic.Message;
    try {
      response = await this.anthropic.messages
        .stream(req.params, { signal: input.signal })
        .finalMessage();
    } catch (err) {
      // Re-throw with a message a marketer can act on; the raw SDK error
      // reaches the browser as an opaque "fetch failed".
      throw new Error(describeError(err), { cause: err });
    }

    const durationMs = performance.now() - start;
    const text = response.content
      .filter((c): c is Anthropic.TextBlock => c.type === "text")
      .map((c) => c.text)
      .join("");

    const result: GenerateResult = {
      text,
      model: req.model,
      durationMs,
      usage: readUsage(response.usage),
    };
    void this.log(input, req, result);
    return result;
  }

  async *generateStream(input: GenerateInput): AsyncIterable<StreamChunk> {
    const req = await this.assemble(input);
    const start = performance.now();
    const accumulated: string[] = [];
    let usage = EMPTY_USAGE;

    try {
      const stream = this.anthropic.messages.stream(req.params, { signal: input.signal });

      for await (const event of stream) {
        if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
          accumulated.push(event.delta.text);
          yield { type: "delta", text: event.delta.text };
        }
      }

      const final = await stream.finalMessage();
      usage = readUsage(final.usage);

      const result: GenerateResult = {
        text: accumulated.join("") || textOf(final),
        model: req.model,
        durationMs: performance.now() - start,
        usage,
      };
      void this.log(input, req, result);
      yield { type: "done", result };
    } catch (err) {
      yield { type: "error", error: describeError(err) };
    }
  }

  private async log(input: GenerateInput, req: AssembledRequest, result: GenerateResult) {
    return logUsage(
      { clientsRoot: this.deps.clientsRoot, clientSlug: req.slug },
      input.clientId,
      input.module,
      req.model,
      result.usage,
      result.durationMs,
    );
  }

  private async assemble(input: GenerateInput): Promise<AssembledRequest> {
    const client = await this.deps.repo.getClient(input.clientId);
    const core = await this.deps.repo.getCoreContext(input.clientId);
    const moduleContext = input.contextScope
      ? await this.deps.repo.getModuleContext(input.clientId, input.contextScope)
      : "";

    const model = resolveModel({
      model: input.model,
      module: input.module,
      globalDefault: this.deps.globalDefaultModel ?? DEFAULT_MODEL,
    });

    // Cache breakpoint 1: the system prompt is byte-identical for every call
    // to this module, so it is read from cache at ~10% of input price.
    const system: Anthropic.TextBlockParam[] = [
      {
        type: "text",
        text: systemPromptFor(input.module, client.language),
        cache_control: { type: "ephemeral" },
      },
    ];

    // Cache breakpoint 2: guidelines are the largest block by far and are
    // stable per (client, module). They must precede the volatile prompt —
    // anything after a breakpoint invalidates nothing before it.
    const content: Anthropic.TextBlockParam[] = [];
    if (input.guidelinesContext?.trim()) {
      content.push({
        type: "text",
        text: input.guidelinesContext,
        cache_control: { type: "ephemeral" },
      });
    }
    const tail = [core.text, moduleContext, input.prompt].filter(Boolean).join("\n\n---\n\n");
    content.push({ type: "text", text: tail });

    const params: Anthropic.MessageCreateParamsStreaming = {
      model,
      system,
      messages: [{ role: "user", content }],
      max_tokens: resolveMaxTokens({ maxTokens: input.maxTokens, module: input.module }),
      // Adaptive thinking replaces the removed `budget_tokens`; `temperature`
      // and friends are rejected outright on current models.
      thinking: { type: "adaptive" },
      output_config: {
        effort: resolveEffort({ effort: input.effort, module: input.module }),
        ...(input.responseSchema
          ? { format: { type: "json_schema" as const, schema: input.responseSchema } }
          : {}),
      },
      stream: true,
    };

    return { params, model, slug: client.slug };
  }
}

interface AssembledRequest {
  params: Anthropic.MessageCreateParamsStreaming;
  model: string;
  slug: string;
}

function textOf(message: Anthropic.Message): string {
  return message.content
    .filter((c): c is Anthropic.TextBlock => c.type === "text")
    .map((c) => c.text)
    .join("");
}

function readUsage(usage: Anthropic.Usage | undefined) {
  return {
    inputTokens: usage?.input_tokens ?? 0,
    outputTokens: usage?.output_tokens ?? 0,
    cacheReadTokens: usage?.cache_read_input_tokens ?? 0,
    cacheCreationTokens: usage?.cache_creation_input_tokens ?? 0,
  };
}

/** Surface actionable API errors instead of a bare "fetch failed". */
export function describeError(err: unknown): string {
  if (err instanceof Anthropic.APIUserAbortError) {
    return "Generation cancelled.";
  }
  if (err instanceof Anthropic.RateLimitError) {
    return "Anthropic rate limit reached. Wait a moment and try again.";
  }
  if (err instanceof Anthropic.AuthenticationError) {
    return "Anthropic rejected the API key. Check ANTHROPIC_API_KEY in .env.local.";
  }
  if (err instanceof Anthropic.BadRequestError) {
    return `Anthropic rejected the request: ${err.message}`;
  }
  if (err instanceof Anthropic.APIConnectionError) {
    return "Could not reach the Anthropic API. Check your network connection.";
  }
  if (err instanceof Anthropic.APIError) {
    return `Anthropic API error ${err.status ?? ""}: ${err.message}`.replace("  ", " ");
  }
  if (err instanceof Error) return err.message;
  return String(err);
}
