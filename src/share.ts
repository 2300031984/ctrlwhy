// The team memory as a file you can commit: accepted rules and the decisions that explain themselves best.
import type { Memory } from "./core/memory";
import { renderDecision, renderRule } from "./core/render";
import { VERSION, day } from "./core/util";

export function exportMemory(m: Memory, format: "md" | "json" = "md"): string {
  const rules = m.store.rules().filter((r) => r.status === "accepted");
  const decisions = Object.values(m.store.decisions())
    .filter((d) => !d.revertedBy && (d.why.length || d.constraints.length) && d.score >= 0.5)
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 40);
  if (format === "json") return JSON.stringify({ generatedBy: `ctrlwhy ${VERSION}`, generatedAt: new Date().toISOString(), rules, decisions }, null, 2) + "\n";
  const lines = [
    "# Team memory",
    "",
    `Written by [Ctrl+Why](https://www.npmjs.com/package/ctrlwhy) ${VERSION} on ${day(new Date().toISOString())} from this repository's history. Quotes are the exact words people wrote in commits, pull requests and reviews.`,
    "",
    "## Rules",
    "",
    ...(rules.length ? rules.map((r) => renderRule(r, false, false)) : ["No accepted rules yet."]),
    "",
    "## Decisions to know about",
  ];
  for (const d of decisions) lines.push("", renderDecision(d, { compact: true }));
  return lines.join("\n") + "\n";
}
