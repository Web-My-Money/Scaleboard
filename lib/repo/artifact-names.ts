import { randomUUID } from "node:crypto";
import slugifyLib from "slugify";

/**
 * Builds a dated, collision-free artifact filename.
 *
 * The previous `${date}-${slug}.json` scheme silently overwrote the earlier
 * result whenever two generations shared a day and a slug — which is the
 * common case (same client, same platform, two attempts). It also produced
 * `2026-08-07-.json` when the slug source was emoji or non-Latin.
 */
export function artifactFilename(parts: {
  /** Human-readable stem, e.g. the client name or the first line of a creative. */
  label: string;
  /** ISO date; defaults to today. */
  date?: Date;
  extension?: string;
}): string {
  const date = (parts.date ?? new Date()).toISOString().slice(0, 10);
  const slug = slugifyLib(parts.label, { lower: true, strict: true, trim: true }).slice(0, 40);
  const suffix = randomUUID().slice(0, 8);
  const ext = parts.extension ?? "json";
  return slug ? `${date}-${slug}-${suffix}.${ext}` : `${date}-${suffix}.${ext}`;
}
