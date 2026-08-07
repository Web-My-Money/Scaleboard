import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getClientRepo } from "@/lib/repo";
import { requireApiPermission, jsonError } from "@/lib/api/guards";
import { isSafeSegment } from "@/lib/api/validate";

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string; filename: string }> },
) {
  const { id, filename } = await params;
  const gate = await requireApiPermission("client.view");
  if ("error" in gate) return gate.error;

  const safeFilename = filename.endsWith(".json") ? filename : `${filename}.json`;
  // This value is joined onto a filesystem path — reject anything that isn't a
  // plain filename rather than trusting URL normalisation to strip traversal.
  if (!isSafeSegment(safeFilename)) return jsonError("Invalid filename", 400);

  const data = await getClientRepo()
    .readArtifact(id, ["creative-requests", safeFilename], z.any())
    .catch(() => null);

  if (data === null) return jsonError("Creative request not found", 404);
  return NextResponse.json(data);
}
