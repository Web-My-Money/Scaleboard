import { describe, it, expect } from "vitest";
import en from "../messages/en.json";
import es from "../messages/es.json";

type Tree = { [key: string]: string | Tree };

function flatten(tree: Tree, prefix = ""): Map<string, string> {
  const out = new Map<string, string>();
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") out.set(path, value);
    else for (const [k, v] of flatten(value, path)) out.set(k, v);
  }
  return out;
}

const EN = flatten(en as Tree);
const ES = flatten(es as Tree);

describe("translation catalogues", () => {
  it("have identical key sets", () => {
    // next-intl throws at render time on a missing key, so a locale drift is a
    // crash for Spanish users that English-only testing would never catch.
    expect([...ES.keys()].filter((k) => !EN.has(k)).sort()).toEqual([]);
    expect([...EN.keys()].filter((k) => !ES.has(k)).sort()).toEqual([]);
  });

  it("have no empty values", () => {
    for (const [locale, catalogue] of [
      ["en", EN],
      ["es", ES],
    ] as const) {
      const blank = [...catalogue].filter(([, v]) => !v.trim()).map(([k]) => k);
      expect(blank, `${locale} has blank values`).toEqual([]);
    }
  });

  it("cover every module view", () => {
    for (const module of [
      "strategy",
      "financials",
      "creativeRequest",
      "emailFlows",
      "testLab",
      "attractionMatrix",
    ]) {
      expect(EN.has(`modules.${module}.title`), `missing modules.${module}.title`).toBe(true);
      expect(EN.has(`modules.${module}.generate`), `missing modules.${module}.generate`).toBe(true);
    }
  });

  it("leaves Spanish actually translated, not copied from English", () => {
    // Guards against a locale file that was duplicated and never translated.
    const actions = ["modules.common.generate", "modules.common.cancel", "modules.common.copied"];
    for (const key of actions) {
      expect(ES.get(key), `${key} looks untranslated`).not.toBe(EN.get(key));
    }
  });
});
