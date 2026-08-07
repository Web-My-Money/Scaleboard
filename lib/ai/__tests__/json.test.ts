import { describe, it, expect } from "vitest";
import { extractJson } from "../json";

describe("extractJson", () => {
  it("parses a clean JSON response", () => {
    expect(extractJson('{"a":1}')).toEqual({ a: 1 });
  });

  it("unwraps a fenced code block", () => {
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJson('```\n{"a":1}\n```')).toEqual({ a: 1 });
  });

  it("finds JSON wrapped in prose", () => {
    expect(extractJson('Here is the result:\n{"a":1}\nHope that helps!')).toEqual({ a: 1 });
  });

  it("does not stop at a brace inside a string literal", () => {
    // The old greedy regex spanned first-{ to last-}, so copy containing
    // braces silently corrupted the parse.
    const raw = '{"copy":"Use {brand} here","cta":"Go"}';
    expect(extractJson(raw)).toEqual({ copy: "Use {brand} here", cta: "Go" });
  });

  it("survives a trailing brace in prose after the payload", () => {
    const raw = 'Result: {"a":1}\n\nNote: use the {placeholder} token.}';
    expect(extractJson(raw)).toEqual({ a: 1 });
  });

  it("handles escaped quotes inside strings", () => {
    expect(extractJson('{"q":"she said \\"hi\\""}')).toEqual({ q: 'she said "hi"' });
  });

  it("parses a top-level array", () => {
    expect(extractJson("[1,2,3]")).toEqual([1, 2, 3]);
  });

  it("returns null for unparseable input", () => {
    expect(extractJson("no json here")).toBeNull();
    expect(extractJson("")).toBeNull();
    expect(extractJson("{ definitely not json ")).toBeNull();
  });
});
