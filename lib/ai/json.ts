/**
 * Best-effort JSON extraction from a model response.
 *
 * With `output_config.format` set (see response-schemas.ts) the response is
 * already guaranteed-parseable and the first `JSON.parse` here succeeds. This
 * is the safety net for providers or models that don't honour the constraint —
 * chiefly OpenRouter.
 *
 * Replaces a greedy `/\{[\s\S]*\}/` match that was copy-pasted into six route
 * files. That pattern spanned from the first `{` anywhere in the response to
 * the last `}` anywhere, so a single stray brace in surrounding prose turned a
 * complete generation into a parse failure.
 */

/** Strip ```json / ``` fences the model may wrap the payload in. */
function stripFences(raw: string): string {
  const fenced = raw.match(/```(?:json)?\s*\n?([\s\S]*?)```/i);
  return (fenced?.[1] ?? raw).trim();
}

/**
 * Scan for the first balanced `{...}` or `[...]`, respecting string literals
 * and escapes so braces inside copy (`"use {brand} here"`) don't break it.
 */
function firstBalanced(text: string): string | null {
  const start = text.search(/[{[]/);
  if (start < 0) return null;

  const openChar = text[start];
  const closeChar = openChar === "{" ? "}" : "]";
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];

    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;

    if (ch === openChar) depth += 1;
    else if (ch === closeChar) {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

/** Returns the parsed value, or null if nothing parseable was found. */
export function extractJson<T = unknown>(raw: string): T | null {
  if (!raw?.trim()) return null;
  const cleaned = stripFences(raw);

  try {
    return JSON.parse(cleaned) as T;
  } catch {
    // fall through to balanced scan
  }

  const candidate = firstBalanced(cleaned);
  if (!candidate) return null;
  try {
    return JSON.parse(candidate) as T;
  } catch {
    return null;
  }
}
