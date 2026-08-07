import { type NextRequest } from "next/server";
import { z } from "zod";
import { getClientRepo } from "@/lib/repo";
import { getGuidelinesRepo } from "@/lib/guidelines";
import { BRIEF_SCHEMA } from "@/lib/ai";
import { requireApiPermission, requireAiClient, jsonError } from "@/lib/api/guards";
import { sseResponse } from "@/lib/api/sse";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Roughly 100k tokens — beyond this the paste is a document, not a brief. */
const MAX_PASTE_CHARS = 400_000;

const RequestSchema = z.object({
  rawPaste: z.string().trim().min(1).max(MAX_PASTE_CHARS),
});

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const gate = await requireApiPermission("brief.edit");
  if ("error" in gate) return gate.error;

  const parsed = RequestSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError(parsed.error.issues[0]?.message ?? "Invalid paste", 400);

  // Persist the raw paste BEFORE the AI call so a failed generation never
  // loses the user's input.
  const now = new Date().toISOString();
  await getClientRepo().saveBriefDraft(id, {
    rawPaste: parsed.data.rawPaste,
    createdAt: now,
    updatedAt: now,
  });

  const aiGate = await requireAiClient();
  if ("error" in aiGate) return aiGate.error;
  const { ai } = aiGate;

  const client = await getClientRepo().getClient(id);
  const { text: guidelinesContext } = await getGuidelinesRepo()
    .assembleGuidelinesContext(client.slug, "brief-structurer")
    .catch(() => ({ text: "" }));

  return sseResponse(
    async (send) => {
      const iter = ai.generateStream({
        clientId: id,
        module: "brief-structurer",
        prompt: parsed.data.rawPaste,
        responseSchema: BRIEF_SCHEMA,
        guidelinesContext: guidelinesContext || undefined,
        signal: req.signal,
      });
      for await (const chunk of iter) {
        send(chunk);
      }
    },
    { signal: req.signal },
  );
}
