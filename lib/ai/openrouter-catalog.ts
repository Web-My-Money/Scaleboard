/**
 * Runtime validation of OpenRouter model slugs.
 *
 * Slugs are the one thing we cannot safely hardcode: OpenRouter renames and
 * retires them independently of Anthropic's model IDs, and a wrong slug fails
 * in the worst possible way — either a bare 404, or (if it happens to resolve
 * to an older model) a silent downgrade that nobody notices until output
 * quality drops.
 *
 * So instead of trusting a static map, we check it against the live catalogue
 * once per process and turn a bad slug into an actionable error that names the
 * available alternatives.
 */

export interface CatalogEntry {
  id: string;
  name?: string;
}

const CACHE_TTL_MS = 30 * 60 * 1000;

let cache: { fetchedAt: number; ids: Set<string> } | null = null;
let inFlight: Promise<Set<string>> | null = null;

export class UnknownModelError extends Error {
  constructor(
    readonly slug: string,
    readonly suggestions: string[],
  ) {
    super(
      suggestions.length
        ? `OpenRouter has no model "${slug}". Closest available: ${suggestions.join(", ")}. ` +
          `Set the exact slug in Settings → Default model.`
        : `OpenRouter has no model "${slug}", and no Anthropic models were found in its catalogue.`,
    );
    this.name = "UnknownModelError";
  }
}

async function fetchCatalog(baseUrl: string, apiKey: string): Promise<Set<string>> {
  const res = await fetch(`${baseUrl}/models`, {
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  if (!res.ok) throw new Error(`OpenRouter /models returned ${res.status}`);
  const json = (await res.json()) as { data?: CatalogEntry[] };
  return new Set((json.data ?? []).map((m) => m.id).filter(Boolean));
}

async function loadCatalog(baseUrl: string, apiKey: string): Promise<Set<string>> {
  if (cache && Date.now() - cache.fetchedAt < CACHE_TTL_MS) return cache.ids;
  if (inFlight) return inFlight;

  inFlight = fetchCatalog(baseUrl, apiKey)
    .then((ids) => {
      cache = { fetchedAt: Date.now(), ids };
      return ids;
    })
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

/** Ranks catalogue entries by shared token overlap with the requested slug. */
export function suggestSlugs(slug: string, available: Iterable<string>, limit = 3): string[] {
  const wanted = new Set(slug.toLowerCase().split(/[/\-.]/).filter(Boolean));
  return [...available]
    .filter((id) => id.startsWith("anthropic/"))
    .map((id) => {
      const parts = new Set(id.toLowerCase().split(/[/\-.]/).filter(Boolean));
      let overlap = 0;
      for (const p of parts) if (wanted.has(p)) overlap += 1;
      return { id, overlap };
    })
    .sort((a, b) => b.overlap - a.overlap || a.id.localeCompare(b.id))
    .slice(0, limit)
    .map((m) => m.id);
}

/**
 * Verifies the slug exists. Returns it unchanged when valid.
 *
 * If the catalogue can't be reached we let the slug through rather than
 * blocking a generation on a health check — the downstream call will surface
 * the real error.
 */
export async function assertKnownModel(
  slug: string,
  opts: { baseUrl: string; apiKey: string },
): Promise<string> {
  let ids: Set<string>;
  try {
    ids = await loadCatalog(opts.baseUrl, opts.apiKey);
  } catch {
    return slug;
  }
  if (ids.has(slug)) return slug;
  throw new UnknownModelError(slug, suggestSlugs(slug, ids));
}

/** For tests. */
export function __resetCatalogForTests(): void {
  cache = null;
  inFlight = null;
}
