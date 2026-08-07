/**
 * GET  /api/clients/:id/strategy  — load saved densification pack
 * POST /api/clients/:id/strategy  — generate + stream + save
 */
import { NextResponse, type NextRequest } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { getClientRepo } from "@/lib/repo";
import { getGuidelinesRepo } from "@/lib/guidelines";
import {
  extractJson,
  STRATEGY_CORE_SCHEMA,
  STRATEGY_TACTICS_SCHEMA,
  STRATEGY_JOURNEY_SCHEMA,
} from "@/lib/ai";
import { requireApiPermission, requireAiClient, jsonError } from "@/lib/api/guards";
import { sseResponse } from "@/lib/api/sse";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PACK = "densification-pack";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const gate = await requireApiPermission("client.view");
  if ("error" in gate) return gate.error;
  const repo = getClientRepo();
  const [angles, hooks, channels, lp, journey] = await Promise.all([
    repo.readArtifact(id, [PACK, "angles.json"], z.array(z.any())).catch(() => null),
    repo.readArtifact(id, [PACK, "hooks.json"], z.array(z.any())).catch(() => null),
    repo.readArtifact(id, [PACK, "channels.json"], z.any()).catch(() => null),
    repo.readArtifact(id, [PACK, "landing-page.json"], z.any()).catch(() => null),
    repo.readArtifact(id, [PACK, "user-journey.json"], z.any()).catch(() => null),
  ]);
  return NextResponse.json({ angles, hooks, channels, lp, journey });
}

const RequestSchema = z.object({ includeJourney: z.boolean().default(true) });

interface RawAngle {
  id?: unknown;
  name?: unknown;
  belief?: unknown;
  counter?: unknown;
  emotion?: unknown;
  proposition?: unknown;
  [key: string]: unknown;
}

/**
 * Normalises a model-authored angle onto our stable shape.
 *
 * The spread comes FIRST so our generated fields win. Previously it came last,
 * which let the model's own `id` (a small integer, reused across runs)
 * overwrite the UUID — breaking the `angleId` lookup that Creative Request
 * relies on to attach hooks to the right angle. `modelId` preserves the
 * original so hooks generated in the same run can still be matched.
 */
function normalizeAngle(raw: RawAngle, now: string) {
  return {
    ...raw,
    id: randomUUID(),
    modelId: raw.id ?? null,
    title: String(raw.name ?? raw.title ?? ""),
    beliefAttacked: String(raw.belief ?? ""),
    counterBelief: String(raw.counter ?? ""),
    emotionalDriver: String(raw.emotion ?? ""),
    proposition: String(raw.proposition ?? ""),
    status: "draft" as const,
    createdAt: now,
    updatedAt: now,
  };
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const gate = await requireApiPermission("module.strategy.run");
  if ("error" in gate) return gate.error;

  const parsedBody = RequestSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsedBody.success) return jsonError(parsedBody.error.message, 400);
  const { includeJourney } = parsedBody.data;

  const repo = getClientRepo();
  const client = await repo.getClient(id);
  const brief = await repo.getBrief(id);
  if (!brief) return jsonError("Brief not committed yet", 400);

  const aiGate = await requireAiClient();
  if ("error" in aiGate) return aiGate.error;
  const { ai } = aiGate;

  const { text: guidelinesContext } = await getGuidelinesRepo()
    .assembleGuidelinesContext(client.slug, "strategy")
    .catch(() => ({ text: "" }));

  const briefText =
    `Client: ${client.name}\nVertical: ${client.vertical}\n\n` +
    `Offer: ${brief.frontmatter.offer}\n` +
    `ICP: ${brief.frontmatter.icp}\n` +
    `USP: ${brief.frontmatter.usp}\n` +
    `KPI: ${brief.frontmatter.kpi}\n` +
    `Budget: ${brief.frontmatter.budget}\n` +
    (brief.frontmatter.competitors.length
      ? `Competitors: ${brief.frontmatter.competitors.map((c) => c.name).join(", ")}\n`
      : "") +
    `\n${brief.body}`;

  return sseResponse(
    async (send) => {
      send({ type: "phase", phase: "core", label: "Generating angles & hooks…" });

      // Blocks 1 and 2 are independent — run them concurrently and let each
      // land as soon as it's ready. `allSettled` so one failure can't discard
      // the other block's (already billed) output.
      const [coreResult, tacticsResult] = await Promise.allSettled([
        ai.generate({
          clientId: id,
          module: "strategy",
          prompt: `GENERATE BLOCK 1 ONLY (core strategy + angles). Be concise — max 8 angles.\n\n${briefText}`,
          guidelinesContext: guidelinesContext || undefined,
          responseSchema: STRATEGY_CORE_SCHEMA,
          signal: req.signal,
        }),
        ai.generate({
          clientId: id,
          module: "strategy",
          prompt: `GENERATE BLOCK 2 ONLY (hooks, channels, LP). 3-4 hooks per angle max.\n\n${briefText}`,
          guidelinesContext: guidelinesContext || undefined,
          responseSchema: STRATEGY_TACTICS_SCHEMA,
          signal: req.signal,
        }),
      ]);

      let angleCount = 0;

      if (coreResult.status === "fulfilled") {
        const parsed = extractJson<{ angles?: RawAngle[] }>(coreResult.value.text);
        if (parsed) {
          const now = new Date().toISOString();
          const angles = Array.isArray(parsed.angles) ? parsed.angles : [];
          angleCount = angles.length;
          const normalized = angles.map((a) => normalizeAngle(a, now));
          send({ type: "block", block: "core", data: { ...parsed, angles: normalized } });
          await repo
            .writeArtifact(id, [PACK, "angles.json"], normalized, z.array(z.any()))
            .catch(() => null);
        }
      } else {
        send({ type: "warning", block: "core", error: describe(coreResult.reason) });
      }

      if (tacticsResult.status === "fulfilled") {
        const parsed = extractJson<Record<string, unknown>>(tacticsResult.value.text);
        if (parsed) {
          send({ type: "block", block: "tactics", data: parsed });
          await Promise.all([
            repo
              .writeArtifact(
                id,
                [PACK, "hooks.json"],
                Array.isArray(parsed.hooks) ? parsed.hooks : [],
                z.array(z.any()),
              )
              .catch(() => null),
            repo
              .writeArtifact(id, [PACK, "channels.json"], parsed.channels ?? [], z.any())
              .catch(() => null),
            repo
              .writeArtifact(id, [PACK, "landing-page.json"], parsed.lp ?? {}, z.any())
              .catch(() => null),
          ]);
        }
      } else {
        send({ type: "warning", block: "tactics", error: describe(tacticsResult.reason) });
      }

      // Block 3 depends on having angles; failure here is non-fatal because
      // blocks 1 and 2 are already persisted.
      if (includeJourney && angleCount > 0) {
        send({ type: "phase", phase: "journey", label: "Mapping user journey…" });
        try {
          const journeyResult = await ai.generate({
            clientId: id,
            module: "strategy",
            prompt: `GENERATE BLOCK 3 ONLY (user journey map). Keep it to 5-6 stages max.\n\n${briefText}`,
            guidelinesContext: guidelinesContext || undefined,
            responseSchema: STRATEGY_JOURNEY_SCHEMA,
            effort: "medium",
            signal: req.signal,
          });
          const journey = extractJson(journeyResult.text);
          if (journey) {
            send({ type: "block", block: "journey", data: journey });
            await repo
              .writeArtifact(id, [PACK, "user-journey.json"], journey, z.any())
              .catch(() => null);
          }
        } catch (err) {
          send({ type: "warning", block: "journey", error: describe(err) });
        }
      }

      if (coreResult.status === "rejected" && tacticsResult.status === "rejected") {
        send({ type: "error", error: describe(coreResult.reason) });
        return;
      }
      send({ type: "done" });
    },
    { signal: req.signal },
  );
}

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
