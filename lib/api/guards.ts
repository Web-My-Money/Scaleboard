import { NextResponse } from "next/server";
import { getSessionProvider } from "@/lib/team";
import { requirePermission, PermissionDeniedError, type Action } from "@/lib/permissions";
import { getAiClient, AiConfigError, type AiClient } from "@/lib/ai";

export async function requireApiPermission(action: Action) {
  const user = await getSessionProvider().getCurrentUser();
  try {
    requirePermission(user, action);
    return { user };
  } catch (err) {
    if (err instanceof PermissionDeniedError) {
      return {
        error: NextResponse.json(
          { error: err.message, action: err.action },
          { status: user ? 403 : 401 },
        ),
      };
    }
    throw err;
  }
}

export function jsonError(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

/**
 * Resolves the AI client, converting misconfiguration into a synchronous 503
 * rather than an error mid-stream (which the browser reports as "Failed to
 * fetch" with no usable detail).
 */
export async function requireAiClient(): Promise<{ ai: AiClient } | { error: NextResponse }> {
  try {
    return { ai: await getAiClient() };
  } catch (err) {
    if (err instanceof AiConfigError) return { error: jsonError(err.message, 503) };
    return { error: jsonError(err instanceof Error ? err.message : "AI unavailable", 503) };
  }
}
