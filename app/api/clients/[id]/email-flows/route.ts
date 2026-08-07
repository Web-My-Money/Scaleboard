import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getClientRepo } from "@/lib/repo";
import { getGuidelinesRepo } from "@/lib/guidelines";
import { extractJson, EMAIL_FLOW_SCHEMA } from "@/lib/ai";
import { requireApiPermission, requireAiClient, jsonError } from "@/lib/api/guards";
import { sseResponse } from "@/lib/api/sse";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const FLOW_TYPES = [
  "lead-nurture",
  "pre-call",
  "no-show-recovery",
  "sales-follow-up",
  "reactivation",
  "onboarding",
] as const;
type FlowType = (typeof FLOW_TYPES)[number];

const FLOW_LABELS: Record<FlowType, string> = {
  "lead-nurture": "Lead Nurture",
  "pre-call": "Pre-Call",
  "no-show-recovery": "No-Show Recovery",
  "sales-follow-up": "Sales Follow-Up",
  reactivation: "Reactivation",
  onboarding: "Client Onboarding",
};

const FLOW_TRIGGERS: Record<FlowType, string> = {
  "lead-nurture": "New lead opts in / fills form",
  "pre-call": "Appointment booked — send before the call",
  "no-show-recovery": "Appointment was missed / no-show tagged",
  "sales-follow-up": "Call completed — prospect did not close",
  reactivation: "Lead went cold (30+ days no activity)",
  onboarding: "New client signs contract / pays first invoice",
};

const GenerateSchema = z.object({ flowType: z.enum(FLOW_TYPES) });

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const gate = await requireApiPermission("client.view");
  if ("error" in gate) return gate.error;
  const repo = getClientRepo();
  const flows = await Promise.all(
    FLOW_TYPES.map(async (ft) => {
      const data = await repo
        .readArtifact(id, ["email-flows", `${ft}.json`], z.any())
        .catch(() => null);
      return { type: ft, label: FLOW_LABELS[ft], exists: data !== null, data };
    }),
  );
  return NextResponse.json(flows);
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const gate = await requireApiPermission("module.email-flows.edit");
  if ("error" in gate) return gate.error;

  const body = await req.json().catch(() => ({}));
  const input = GenerateSchema.safeParse(body);
  if (!input.success) return jsonError(input.error.message, 400);

  const client = await getClientRepo().getClient(id);
  const brief = await getClientRepo().getBrief(id);
  if (!brief) return jsonError("Brief not committed yet", 400);

  const aiGate = await requireAiClient();
  if ("error" in aiGate) return aiGate.error;
  const { ai } = aiGate;

  const ft = input.data.flowType;
  const { text: guidelinesContext } = await getGuidelinesRepo()
    .assembleGuidelinesContext(client.slug, "email-flows")
    .catch(() => ({ text: "" }));

  const prompt = `Generate a "${FLOW_LABELS[ft]}" email automation flow for GoHighLevel.

Client: ${client.name} | Vertical: ${client.vertical}
Trigger: ${FLOW_TRIGGERS[ft]}

Brief:
- Offer: ${brief.frontmatter.offer}
- ICP: ${brief.frontmatter.icp}
- USP: ${brief.frontmatter.usp}
- KPI: ${brief.frontmatter.kpi}
- Budget: ${brief.frontmatter.budget}

Generate 6-10 steps. Include emails with full body copy, SMS messages, waits, conditions, and GHL actions.
The flow should be production-ready — the team can import it directly.`;

  return sseResponse(
    async (send) => {
      const result = await ai.generate({
        clientId: id,
        module: "email-flows",
        prompt,
        guidelinesContext: guidelinesContext || undefined,
        responseSchema: EMAIL_FLOW_SCHEMA,
        signal: req.signal,
      });

      const parsed = extractJson(result.text);
      if (!parsed) {
        send({ type: "error", error: "Could not parse flow JSON" });
        return;
      }
      await getClientRepo().writeArtifact(id, ["email-flows", `${ft}.json`], parsed, z.any());
      send({ type: "done", data: parsed, flowType: ft, usage: result.usage });
    },
    { signal: req.signal },
  );
}
