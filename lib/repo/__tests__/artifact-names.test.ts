import { describe, it, expect } from "vitest";
import { artifactFilename } from "../artifact-names";
import { isSafeSegment } from "@/lib/api/validate";

const DATE = new Date("2026-08-07T12:00:00.000Z");

describe("artifactFilename", () => {
  it("prefixes with the ISO date and slugifies the label", () => {
    const name = artifactFilename({ label: "Acme Med Spa - Meta", date: DATE });
    expect(name).toMatch(/^2026-08-07-acme-med-spa-meta-[0-9a-f]{8}\.json$/);
  });

  it("never collides for the same label on the same day", () => {
    // The old scheme was `${date}-${slug}.json`, so a second run silently
    // overwrote the first — the common case, not an edge case.
    const names = new Set(
      Array.from({ length: 50 }, () => artifactFilename({ label: "Acme", date: DATE })),
    );
    expect(names.size).toBe(50);
  });

  it("still produces a usable name when the label slugifies to nothing", () => {
    const name = artifactFilename({ label: "🎯🎯🎯", date: DATE });
    expect(name).toMatch(/^2026-08-07-[0-9a-f]{8}\.json$/);
    expect(name).not.toContain("--");
  });

  it("produces names that pass the path-segment guard", () => {
    for (const label of ["Acme", "../../etc/passwd", "a/b\\c", "🎯", "  spaced  "]) {
      expect(isSafeSegment(artifactFilename({ label, date: DATE }))).toBe(true);
    }
  });

  it("bounds the slug so long labels can't blow past filesystem limits", () => {
    const name = artifactFilename({ label: "x".repeat(500), date: DATE });
    expect(name.length).toBeLessThan(70);
  });

  it("honours a custom extension", () => {
    expect(artifactFilename({ label: "notes", date: DATE, extension: "md" })).toMatch(/\.md$/);
  });
});
