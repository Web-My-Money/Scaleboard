import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getClientRepo } from "@/lib/repo";
import { artifactFilename } from "@/lib/repo/artifact-names";
import { getGuidelinesRepo } from "@/lib/guidelines";
import { extractJson, ATTRACTION_MATRIX_SCHEMA } from "@/lib/ai";
import { requireApiPermission, requireAiClient, jsonError } from "@/lib/api/guards";
import { sseResponse } from "@/lib/api/sse";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Bounded so a giant paste can't blow past the context budget or the bill. */
const MAX_CREATIVE_CHARS = 20_000;

const AnalyzeSchema = z.object({
  creative: z.string().trim().min(1, "Paste the copy or concept to analyze"),
});

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const gate = await requireApiPermission("client.view");
  if ("error" in gate) return gate.error;
  const analyses = await getClientRepo().listArtifacts(id, "attraction-matrix").catch(() => []);
  return NextResponse.json(analyses);
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const gate = await requireApiPermission("module.attraction-matrix.run");
  if ("error" in gate) return gate.error;

  const input = AnalyzeSchema.safeParse(await req.json().catch(() => ({})));
  if (!input.success) return jsonError(input.error.issues[0]?.message ?? "Invalid input", 400);
  const creative = input.data.creative.slice(0, MAX_CREATIVE_CHARS);

  const client = await getClientRepo().getClient(id);
  const brief = await getClientRepo().getBrief(id);

  const aiGate = await requireAiClient();
  if ("error" in aiGate) return aiGate.error;
  const { ai } = aiGate;

  const { text: guidelinesContext } = await getGuidelinesRepo()
    .assembleGuidelinesContext(client.slug, "attraction-matrix")
    .catch(() => ({ text: "" }));

  const prompt = `Analyze this creative/copy through the Attraction Matrix (5 Han dimensions):

Client: ${client.name} | Vertical: ${client.vertical}
${brief ? `Offer: ${brief.frontmatter.offer}\nICP: ${brief.frontmatter.icp}` : ""}

Creative to analyze:
"""
${creative}
"""

Score each dimension 1-10. Provide a rewritten "after" version that improves all dimensions.`;

  return sseResponse(
    async (send) => {
      const result = await ai.generate({
        clientId: id,
        module: "attraction-matrix",
        prompt,
        guidelinesContext: guidelinesContext || undefined,
        responseSchema: ATTRACTION_MATRIX_SCHEMA,
        signal: req.signal,
      });

      const parsed = extractJson(result.text);
      if (!parsed) {
        send({ type: "error", error: "Could not parse matrix JSON" });
        return;
      }
      const filename = artifactFilename({ label: creative.slice(0, 60) });
      await getClientRepo().writeArtifact(id, ["attraction-matrix", filename], parsed, z.any());
      send({ type: "done", data: parsed, filename, usage: result.usage });
    },
    { signal: req.signal },
  );
}
