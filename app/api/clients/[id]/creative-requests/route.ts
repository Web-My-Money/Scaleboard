/**
 * GET  /api/clients/:id/creative-requests — list saved requests
 * POST /api/clients/:id/creative-requests — generate a new one (SSE)
 */
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getClientRepo } from "@/lib/repo";
import { artifactFilename } from "@/lib/repo/artifact-names";
import { getGuidelinesRepo } from "@/lib/guidelines";
import { extractJson, CREATIVE_REQUEST_SCHEMA } from "@/lib/ai";
import { requireApiPermission, requireAiClient, jsonError } from "@/lib/api/guards";
import { sseResponse } from "@/lib/api/sse";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const GenerateSchema = z.object({
  angleId: z.union([z.string(), z.number()]).optional(),
  platform: z.string().max(60).default("Meta"),
  objective: z.string().max(60).default("Leads"),
  funnelStage: z.string().max(60).default("Cold"),
  numStatics: z.number().int().min(0).max(8).default(3),
  numVideos: z.number().int().min(0).max(6).default(2),
  numCarousels: z.number().int().min(0).max(4).default(0),
  notes: z.string().max(4_000).optional(),
});

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const gate = await requireApiPermission("client.view");
  if ("error" in gate) return gate.error;
  const artifacts = await getClientRepo().listArtifacts(id, "creative-requests");
  return NextResponse.json(artifacts);
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const gate = await requireApiPermission("module.creative-request.edit");
  if ("error" in gate) return gate.error;

  const input = GenerateSchema.safeParse(await req.json().catch(() => ({})));
  if (!input.success) return jsonError(input.error.message, 400);
  const opts = input.data;

  if (opts.numStatics + opts.numVideos + opts.numCarousels === 0) {
    return jsonError("Request at least one static, video, or carousel", 400);
  }

  const repo = getClientRepo();
  const client = await repo.getClient(id);
  const brief = await repo.getBrief(id);
  if (!brief) return jsonError("Brief not committed yet", 400);

  const aiGate = await requireAiClient();
  if ("error" in aiGate) return aiGate.error;
  const { ai } = aiGate;

  const [angles, hooks] = await Promise.all([
    repo
      .readArtifact(id, ["densification-pack", "angles.json"], z.array(z.any()))
      .catch(() => null),
    repo.readArtifact(id, ["densification-pack", "hooks.json"], z.array(z.any())).catch(() => null),
  ]);

  // Angles carry both our stable UUID and the model's original numeric id;
  // match on either so a hook generated in the same run still resolves.
  const wanted = opts.angleId !== undefined ? String(opts.angleId) : null;
  const selectedAngle =
    (wanted
      ? angles?.find(
          (a: Record<string, unknown>) =>
            String(a.id) === wanted || String(a.modelId ?? "") === wanted,
        )
      : undefined) ?? angles?.[0];

  const selectedHooks = selectedAngle
    ? (hooks ?? []).filter(
        (h: Record<string, unknown>) =>
          String(h.angleId) === String(selectedAngle.modelId ?? selectedAngle.id),
      )
    : (hooks ?? []);

  const { text: guidelinesContext } = await getGuidelinesRepo()
    .assembleGuidelinesContext(client.slug, "creative-request")
    .catch(() => ({ text: "" }));

  const angleBlock = selectedAngle
    ? `Selected Angle:
- Name: ${selectedAngle.title ?? selectedAngle.name ?? ""}
- Belief attacked: ${selectedAngle.beliefAttacked ?? selectedAngle.belief ?? ""}
- Counter belief: ${selectedAngle.counterBelief ?? selectedAngle.counter ?? ""}
- Emotion: ${selectedAngle.emotionalDriver ?? selectedAngle.emotion ?? ""}
- Proposition: ${selectedAngle.proposition ?? ""}`
    : "No angle selected — choose the strongest angle from the brief.";

  const hookBlock = selectedHooks.length
    ? `Top hooks for this angle:\n${selectedHooks
        .slice(0, 5)
        .map((h: Record<string, unknown>, i: number) => `${i + 1}. [${h.pattern}] ${h.text}`)
        .join("\n")}`
    : "";

  const prompt = `Generate a complete WMM Creative Request for:

Client: ${client.name}
Vertical: ${client.vertical}
Platform: ${opts.platform}
Objective: ${opts.objective}
Funnel Stage: ${opts.funnelStage}

Brief summary:
- Offer: ${brief.frontmatter.offer}
- ICP: ${brief.frontmatter.icp}
- USP: ${brief.frontmatter.usp}
- KPI: ${brief.frontmatter.kpi}

${angleBlock}

${hookBlock}

${opts.notes ? `Additional notes: ${opts.notes}` : ""}

QUANTITIES REQUIRED (generate exactly this many — no more, no less):
- Static angles: ${opts.numStatics}${opts.numStatics === 0 ? " (return an empty array)" : ""}
- Video angles: ${opts.numVideos}${opts.numVideos === 0 ? " (return an empty array)" : ""}
- Carousel angles: ${opts.numCarousels}${opts.numCarousels === 0 ? " (return an empty array)" : ""}

Follow the WMM Creative Request SOP from the guidelines exactly.
Every requested creative type must be fully populated with complete copy.`;

  return sseResponse(
    async (send) => {
      const result = await ai.generate({
        clientId: id,
        module: "creative-request",
        prompt,
        guidelinesContext: guidelinesContext || undefined,
        responseSchema: CREATIVE_REQUEST_SCHEMA,
        signal: req.signal,
      });

      const parsed = extractJson(result.text);
      if (!parsed) {
        send({ type: "error", error: "Could not parse creative request JSON" });
        return;
      }

      const filename = artifactFilename({ label: `${client.name}-${opts.platform}` });
      await repo.writeArtifact(id, ["creative-requests", filename], parsed, z.any());
      send({ type: "done", data: parsed, filename, usage: result.usage });
    },
    { signal: req.signal },
  );
}
