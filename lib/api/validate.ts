import type { ModuleId } from "@/lib/ai/defaults";

/**
 * Route params flow straight into `path.join`, so anything that isn't a plain
 * filename segment has to be rejected before it reaches the filesystem.
 * Next normalises most `../` in the URL, but that is a routing convenience,
 * not a security boundary — this is.
 */
const SAFE_SEGMENT = /^[a-z0-9][a-z0-9._-]{0,120}$/i;

export function isSafeSegment(value: string): boolean {
  if (!SAFE_SEGMENT.test(value)) return false;
  // Belt and braces: no traversal even if the charset above ever widens.
  return !value.includes("..") && !value.includes("/") && !value.includes("\\");
}

const MODULE_IDS: ReadonlyArray<ModuleId | "general"> = [
  "general",
  "brief-structurer",
  "strategy",
  "creative-request",
  "financials",
  "email-flows",
  "attraction-matrix",
  "test-lab",
];

/** Narrows an untrusted path segment to a known module, or null. */
export function parseModuleId(value: string): ModuleId | "general" | null {
  return (MODULE_IDS as ReadonlyArray<string>).includes(value)
    ? (value as ModuleId | "general")
    : null;
}
