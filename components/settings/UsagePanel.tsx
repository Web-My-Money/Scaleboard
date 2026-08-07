import type { UsageSummary } from "@/lib/ai/usage-summary";
import { formatUsd } from "@/lib/ai/pricing";

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

const MODULE_LABELS: Record<string, string> = {
  "brief-structurer": "Brief",
  strategy: "Strategy",
  "creative-request": "Creative Request",
  financials: "Financials",
  "email-flows": "Email Flows",
  "attraction-matrix": "Attraction Matrix",
  "test-lab": "Test Lab",
};

/**
 * Renders the per-client AI spend recorded in `.usage.jsonl`.
 *
 * Server component: the log lives on disk next to the client's artifacts and
 * there's no reason to ship it to the browser.
 */
export function UsagePanel({ summary }: { summary: UsageSummary }) {
  if (summary.totalCalls === 0) {
    return (
      <section className="glass-card-elevated p-4 flex flex-col gap-2">
        <h2 className="text-lg font-semibold">AI usage</h2>
        <p className="text-sm" style={{ color: "var(--color-secondary)" }}>
          No generations yet for this client.
        </p>
      </section>
    );
  }

  const anyReported = summary.byModule.some((m) => m.hasReportedCost);

  return (
    <section className="glass-card-elevated p-4 flex flex-col gap-4">
      <div>
        <h2 className="text-lg font-semibold">AI usage</h2>
        <p className="text-sm mt-1" style={{ color: "var(--color-secondary)" }}>
          {summary.totalCalls} generation{summary.totalCalls === 1 ? "" : "s"}
          {summary.lastCallAt && ` · last ${new Date(summary.lastCallAt).toLocaleDateString()}`}
          {" · "}
          {anyReported ? "billed amounts from the provider" : "estimated from list prices"}
        </p>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Stat label="Spend" value={formatUsd(summary.totalCostUsd)} />
        <Stat label="Input" value={formatTokens(summary.totalInputTokens)} />
        <Stat label="Output" value={formatTokens(summary.totalOutputTokens)} />
        <Stat
          label="Cache hits"
          value={`${Math.round(summary.cacheHitRate * 100)}%`}
          hint={
            summary.cacheHitRate < 0.2
              ? "Low — guidelines may be changing between calls"
              : undefined
          }
        />
      </div>

      <div className="flex flex-col gap-1">
        {summary.byModule.map((m) => (
          <div
            key={m.module}
            className="flex items-center justify-between gap-3 text-sm py-1.5"
            style={{ borderTop: "1px solid rgba(255,255,255,0.06)" }}
          >
            <span style={{ color: "var(--color-text)" }}>
              {MODULE_LABELS[m.module] ?? m.module}
            </span>
            <span className="text-xs tabular-nums" style={{ color: "var(--color-secondary)" }}>
              {m.calls} × · {formatTokens(m.inputTokens + m.outputTokens)} tok
            </span>
            <span className="font-medium tabular-nums w-16 text-right">
              {formatUsd(m.costUsd)}
            </span>
          </div>
        ))}
      </div>

      <p className="text-xs" style={{ color: "var(--color-secondary)" }}>
        Models: <code className="font-mono">{summary.models.join(", ")}</code>
        {summary.skippedLines > 0 && ` · ${summary.skippedLines} unreadable log line(s) skipped`}
      </p>
    </section>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="glass-card p-3 flex flex-col gap-1" title={hint}>
      <div className="stat-value text-xl tabular-nums">{value}</div>
      <div className="label-caps">{label}</div>
      {hint && (
        <div className="text-xs" style={{ color: "var(--color-warning, #E89558)" }}>
          {hint}
        </div>
      )}
    </div>
  );
}
