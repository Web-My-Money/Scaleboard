import { describe, it, expect } from "vitest";
import { isSafeSegment, parseModuleId } from "../validate";

describe("isSafeSegment", () => {
  it("accepts ordinary artifact filenames", () => {
    expect(isSafeSegment("2026-08-07-acme-meta-1a2b3c4d.json")).toBe(true);
    expect(isSafeSegment("wmm-creative-sop.md")).toBe(true);
  });

  it("rejects traversal in every encoding that reaches us decoded", () => {
    for (const bad of [
      "../client.json",
      "../../etc/passwd",
      "..",
      "a/../../b",
      "foo/bar.json",
      "foo\\bar.json",
      "/absolute.json",
    ]) {
      expect(isSafeSegment(bad), `${bad} must be rejected`).toBe(false);
    }
  });

  it("rejects leading punctuation and empty input", () => {
    expect(isSafeSegment("")).toBe(false);
    expect(isSafeSegment(".hidden")).toBe(false);
    expect(isSafeSegment("-dash")).toBe(false);
  });

  it("rejects absurdly long segments", () => {
    expect(isSafeSegment("a".repeat(200))).toBe(false);
  });
});

describe("parseModuleId", () => {
  it("narrows known modules", () => {
    expect(parseModuleId("strategy")).toBe("strategy");
    expect(parseModuleId("general")).toBe("general");
  });

  it("rejects anything not in the union", () => {
    expect(parseModuleId("../../etc")).toBeNull();
    expect(parseModuleId("not-a-module")).toBeNull();
    expect(parseModuleId("")).toBeNull();
  });
});
