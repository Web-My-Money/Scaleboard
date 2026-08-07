import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getClientRepo } from "@/lib/repo";
import { getGuidelinesRepo } from "@/lib/guidelines";
import { extractJson, FINANCIALS_SCHEMA } from "@/lib/ai";
import { requireApiPermission, requireAiClient, jsonError } from "@/lib/api/guards";
import { sseResponse } from "@/lib/api/sse";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const gate = await requireApiPermission("client.view");
  if ("error" in gate) return gate.error;
  const data = await getClientRepo()
    .readArtifact(id, ["densification-pack", "financials.json"], z.any())
    .catch(() => null);
  return NextResponse.json(data);
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const gate = await requireApiPermission("module.financials.run");
  if ("error" in gate) return gate.error;

  const client = await getClientRepo().getClient(id);
  const brief = await getClientRepo().getBrief(id);
  if (!brief) return jsonError("Brief not committed yet", 400);

  const aiGate = await requireAiClient();
  if ("error" in aiGate) return aiGate.error;
  const { ai } = aiGate;

  const { text: guidelinesContext } = await getGuidelinesRepo()
    .assembleGuidelinesContext(client.slug, "financials")
    .catch(() => ({ text: "" }));

  const prompt = `Generate a complete financial model for:

Client: ${client.name}
Vertical: ${client.vertical}
Offer: ${brief.frontmatter.offer}
ICP: ${brief.frontmatter.icp}
KPI: ${brief.frontmatter.kpi}
Budget: ${brief.frontmatter.budget}

${brief.body ? `Additional context:\n${brief.body.slice(0, 2000)}` : ""}

Be realistic. Flag any red flags. Use USD.`;

  return sseResponse(
    async (send) => {
      const result = await ai.generate({
        clientId: id,
        module: "financials",
        prompt,
        guidelinesContext: guidelinesContext || undefined,
        responseSchema: FINANCIALS_SCHEMA,
        signal: req.signal,
      });

      const parsed = extractJson(result.text);
      if (!parsed) {
        send({ type: "error", error: "Could not parse financials JSON" });
        return;
      }
      await getClientRepo().writeArtifact(
        id,
        ["densification-pack", "financials.json"],
        parsed,
        z.any(),
      );
      send({ type: "done", data: parsed, usage: result.usage });
    },
    { signal: req.signal },
  );
}
