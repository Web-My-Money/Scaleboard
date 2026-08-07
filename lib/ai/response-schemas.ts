/**
 * JSON Schemas passed to the API as `output_config.format`, which constrains
 * generation so the response is guaranteed-parseable JSON matching the shape.
 *
 * This replaces regex-scraping the model's prose for a `{...}` blob, which
 * threw away entire (already paid-for) generations whenever the model wrapped
 * its output in a sentence or a code fence.
 *
 * Structured Outputs does NOT support: recursive schemas, numeric bounds
 * (`minimum`/`maximum`/`multipleOf`), string bounds (`minLength`/`maxLength`),
 * or `additionalProperties` values other than `false`. Every object needs
 * `additionalProperties: false`, and every property must appear in `required`
 * — so "optional" fields are modelled as required-but-emptyable.
 */

export type JsonSchema = Record<string, unknown>;

const str = { type: "string" } as const;
const num = { type: "number" } as const;
const bool = { type: "boolean" } as const;
const strArray = { type: "array", items: str } as const;

function obj(properties: Record<string, unknown>): JsonSchema {
  return {
    type: "object",
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  };
}

function arr(items: unknown): JsonSchema {
  return { type: "array", items };
}

function enumOf(...values: string[]): JsonSchema {
  return { type: "string", enum: values };
}

// ── brief-structurer ────────────────────────────────────────────────────────

export const BRIEF_SCHEMA = obj({
  offer: str,
  icp: str,
  usp: str,
  competitors: arr(obj({ name: str, slug: str, notes: str })),
  kpi: str,
  budget: str,
  language: enumOf("es", "en"),
});

// ── strategy (three blocks, generated separately) ───────────────────────────

const FUNNEL = enumOf("TOF", "MOF", "BOF");
const RISK = enumOf("LOW", "MED", "HIGH");

export const STRATEGY_CORE_SCHEMA = obj({
  brand: str,
  tagline: str,
  valueProposition: str,
  saturation: arr(obj({ angle: str, level: enumOf("HIGH", "MED", "LOW"), note: str })),
  gaps: arr(obj({ gap: str, why: str })),
  angles: arr(
    obj({
      id: num,
      name: str,
      belief: str,
      counter: str,
      emotion: str,
      rational: str,
      funnel: FUNNEL,
      risk: RISK,
      proposition: str,
      formats: strArray,
    }),
  ),
});

export const STRATEGY_TACTICS_SCHEMA = obj({
  hooks: arr(
    obj({
      angleId: num,
      text: str,
      pattern: enumOf(
        "contrarian",
        "diagnosis",
        "mechanism",
        "proof-first",
        "identity",
        "curiosity",
        "social-proof",
      ),
      format: enumOf("video", "static", "search"),
    }),
  ),
  channels: arr(obj({ name: str, pct: str, objective: str, formats: strArray, kpi: str })),
  lp: obj({
    hero: str,
    sub: str,
    sections: arr(
      obj({ n: num, name: str, headline: str, copy: str, cta: str, proof: str, objection: str }),
    ),
  }),
  ads: arr(
    obj({
      id: str,
      angleId: num,
      format: str,
      funnel: FUNNEL,
      hook: str,
      prop: str,
      beats: strArray,
      cta: str,
      duration: str,
    }),
  ),
});

export const STRATEGY_JOURNEY_SCHEMA = obj({
  stages: arr(
    obj({
      id: str,
      name: str,
      channel: str,
      type: enumOf("AD", "PAGE", "EMAIL", "CALL", "SMS"),
      emotion: str,
      thought: str,
      message: str,
      cta: str,
      friction: strArray,
      next: str,
      drop: RISK,
      kpi: str,
    }),
  ),
  path: strArray,
});

// ── creative-request ────────────────────────────────────────────────────────

const COPY_OUT = obj({ primaryText: str, headline: str, description: str });
const THEME = enumOf("T-HOOK", "T-CTA", "T-VIS", "S-HOOK", "S-CTA");

export const CREATIVE_REQUEST_SCHEMA = obj({
  campaignInfo: obj({
    client: str,
    campaignName: str,
    dateCreated: str,
    platform: str,
    objective: str,
    funnelStage: str,
  }),
  conversionPoint: obj({ type: str, url: str, primaryCTA: str }),
  context: obj({ icp: str, concept: str }),
  formats: obj({ static: strArray, video: strArray, carousel: strArray, gdn: strArray }),
  staticAngles: arr(
    obj({
      angleNum: str,
      theme: THEME,
      copyIn: obj({ headline: str, subheadline: str, ctaText: str }),
      copyOut: COPY_OUT,
    }),
  ),
  videoAngles: arr(
    obj({
      angleNum: str,
      theme: THEME,
      estimatedLength: str,
      format: str,
      hook: str,
      beats: arr(obj({ beatNum: num, onScreen: str, vo: str })),
      finalCTAFrame: str,
      copyOut: COPY_OUT,
    }),
  ),
  carouselAngles: arr(
    obj({
      angleNum: str,
      theme: THEME,
      slides: arr(obj({ slideNum: num, headline: str, body: str, visual: str })),
      copyOut: COPY_OUT,
    }),
  ),
  landingPage: obj({
    include: bool,
    conversionAction: str,
    primaryCTA: str,
    hero: obj({ h1: str, sub: str, cta: str, scrollText: str }),
    benefits: strArray,
    proof: obj({ type: str, notes: str }),
    finalCTA: obj({ line: str, button: str, reassurance: str }),
  }),
  fileNaming: obj({
    clientCode: str,
    campShort: str,
    files: arr(obj({ type: str, name: str })),
  }),
});

// ── financials ──────────────────────────────────────────────────────────────

const SCENARIO = obj({
  name: str,
  leadsPerMonth: num,
  cpl: num,
  closedDeals: num,
  revenue: num,
  roas: num,
});

export const FINANCIALS_SCHEMA = obj({
  viable: bool,
  summary: str,
  breakEvenCAC: num,
  targetCAC: num,
  maxCAC: num,
  revenuePerLead: num,
  leadsNeeded: num,
  alerts: arr(obj({ level: enumOf("warning", "critical"), message: str })),
  budgetBreakdown: arr(
    obj({
      channel: str,
      amount: num,
      pct: str,
      objective: str,
      expectedLeads: num,
      expectedCPL: num,
    }),
  ),
  scenarios: arr(SCENARIO),
  recommendations: strArray,
  readinessChecks: arr(
    obj({ item: str, status: enumOf("ok", "warning", "critical"), note: str }),
  ),
});

// ── email-flows ─────────────────────────────────────────────────────────────

export const EMAIL_FLOW_SCHEMA = obj({
  flowName: str,
  trigger: str,
  objective: str,
  totalDuration: str,
  summary: str,
  steps: arr(
    obj({
      stepNum: num,
      type: enumOf("email", "sms", "wait", "condition", "action"),
      waitDelay: str,
      conditionLogic: str,
      ghlAction: str,
      email: obj({
        subjectLine: str,
        previewText: str,
        body: str,
        ctaText: str,
        tone: str,
      }),
      sms: obj({ message: str, tone: str }),
      purpose: str,
    }),
  ),
  ghlSetupNotes: strArray,
  tagsNeeded: strArray,
  pipelineStages: strArray,
});

// ── test-lab ────────────────────────────────────────────────────────────────

export const TEST_LAB_SCHEMA = obj({
  experiments: arr(
    obj({
      id: str,
      variable: enumOf("angle", "hook", "format", "proof", "cta", "offer"),
      hypothesis: str,
      hook: str,
      format: str,
      kpi: str,
      audience: str,
      ice: obj({ impact: num, confidence: num, ease: num }),
      iceTotal: num,
      zone: enumOf("bullseye", "ring2", "ring3", "periphery"),
      angleRef: str,
      status: str,
    }),
  ),
  testingNotes: str,
});

// ── attraction-matrix ───────────────────────────────────────────────────────

export const ATTRACTION_MATRIX_SCHEMA = obj({
  creative: str,
  scores: arr(
    obj({
      dimension: enumOf("tension", "gravity", "lightness", "ritual", "alterity"),
      dimensionEs: str,
      score: num,
      diagnosis: str,
      note: str,
    }),
  ),
  totalScore: num,
  overallDiagnosis: str,
  prioritizedChanges: arr(obj({ priority: num, dimension: str, change: str, why: str })),
  before: str,
  after: str,
  summary: str,
});
