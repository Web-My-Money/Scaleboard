import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getClientRepo } from "@/lib/repo";
import { getGuidelinesRepo } from "@/lib/guidelines";
import { extractJson, TEST_LAB_SCHEMA } from "@/lib/ai";
import { requireApiPermission, requireAiClient, jsonError } from "@/lib/api/guards";
import { sseResponse } from "@/lib/api/sse";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TESTS_PATH = ["test-lab", "tests.json"] as const;

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const gate = await requireApiPermission("client.view");
  if ("error" in gate) return gate.error;
  const data = await getClientRepo().readArtifact(id, TESTS_PATH, z.any()).catch(() => null);
  return NextResponse.json(data);
}

const UpdateSchema = z.object({
  _action: z.literal("update"),
  testId: z.string().min(1),
  patch: z.record(z.unknown()),
});

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = await req.json().catch(() => ({}));

  // Inline edit of an existing experiment (status, result, ICE scores).
  if ((body as { _action?: string })?._action === "update") {
    const input = UpdateSchema.safeParse(body);
    if (!input.success) return jsonError(input.error.message, 400);

    const gate = await requireApiPermission("module.test-lab.edit");
    if ("error" in gate) return gate.error;

    const existing = (await getClientRepo()
      .readArtifact(id, TESTS_PATH, z.any())
      .catch(() => null)) as Record<string, unknown> | null;
    if (!existing) return jsonError("No test lab data found", 404);

    const experiments = (existing.experiments as Array<Record<string, unknown>>) ?? [];
    if (!experiments.some((e) => e.id === input.data.testId)) {
      return jsonError(`No experiment with id ${input.data.testId}`, 404);
    }
    const merged = {
      ...existing,
      experiments: experiments.map((e) =>
        e.id === input.data.testId ? { ...e, ...input.data.patch, id: e.id } : e,
      ),
    };
    await getClientRepo().writeArtifact(id, TESTS_PATH, merged, z.any());
    return NextResponse.json(merged);
  }

  const gate = await requireApiPermission("module.test-lab.run");
  if ("error" in gate) return gate.error;

  const client = await getClientRepo().getClient(id);
  const brief = await getClientRepo().getBrief(id);
  if (!brief) return jsonError("Brief not committed yet", 400);

  const aiGate = await requireAiClient();
  if ("error" in aiGate) return aiGate.error;
  const { ai } = aiGate;

  const angles = await getClientRepo()
    .readArtifact(id, ["densification-pack", "angles.json"], z.array(z.any()))
    .catch(() => null);
  const { text: guidelinesContext } = await getGuidelinesRepo()
    .assembleGuidelinesContext(client.slug, "test-lab")
    .catch(() => ({ text: "" }));

  const anglesText = angles?.length
    ? `\nAngles available for testing:\n${angles
        .slice(0, 6)
        .map(
          (a: Record<string, unknown>, i: number) =>
            `${i + 1}. ${a.title ?? a.name} — ${a.proposition ?? ""}`,
        )
        .join("\n")}`
    : "";

  const prompt = `Generate a test backlog for:

Client: ${client.name} | Vertical: ${client.vertical}
Offer: ${brief.frontmatter.offer}
ICP: ${brief.frontmatter.icp}
KPI: ${brief.frontmatter.kpi}${anglesText}

Generate 6 experiments covering different variables (angle, hook, format, proof, cta, offer).
Score each with ICE methodology. Prioritize by Bullseye zone.`;

  return sseResponse(
    async (send) => {
      const result = await ai.generate({
        clientId: id,
        module: "test-lab",
        prompt,
        guidelinesContext: guidelinesContext || undefined,
        responseSchema: TEST_LAB_SCHEMA,
        signal: req.signal,
      });

      const parsed = extractJson(result.text);
      if (!parsed) {
        send({ type: "error", error: "Could not parse test lab JSON" });
        return;
      }
      await getClientRepo().writeArtifact(id, TESTS_PATH, parsed, z.any());
      send({ type: "done", data: parsed, usage: result.usage });
    },
    { signal: req.signal },
  );
}
