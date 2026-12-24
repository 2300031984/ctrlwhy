// Turns answers into compact Markdown for people (CLI) and agents (MCP, hooks). Short on purpose: agents pay for
// every token they read, so each block says the decision, the exact reason, and where it came from.
import type { ContextAnswer, SearchHit, WhyAnswer } from "./memory";
import type { Decision, Quote, Rule, SessionSummary } from "./types";
import { ago, clip, day, prRef } from "./util";

const SRC: Record<string, string> = { commit: "commit", pr: "PR", review: "review", comment: "comment", issue: "issue", agent: "agent", user: "user", session: "session" };

export function q(quote: Quote, max = 260): string {
  const kind = quote.source === "pr" && /\/merge_requests\/\d/.test(quote.url || "") ? "MR" : SRC[quote.source] || quote.source;
  const who = [quote.author, kind].filter(Boolean).join(", ");
  return `> "${clip(quote.text, max)}" (${who})`;
}

export function decisionLine(d: Decision): string {
  const bits = [d.kind, d.pr ? prRef(d) : `${d.commits[0]?.slice(0, 7)}`, day(d.at)];
  return `**${d.title}** (${bits.join(" · ")})`;
}

export function renderDecision(d: Decision, o: { compact?: boolean } = {}): string {
  const lines = [decisionLine(d)];
  const who = `${d.decidedBy.name} (${d.decidedBy.how})${d.approvedBy?.length ? `, approved by ${d.approvedBy.join(", ")}` : ""}`;
  lines.push(`Decided by ${who}.${d.url ? ` ${d.url}` : ""}`);
  if (d.summary) lines.push(`Agent's summary (not a quote): ${clip(d.summary, 300)}`);
  const n = o.compact ? 2 : 4;
  if (d.why.length) { lines.push("Why:"); d.why.slice(0, n).forEach((x) => lines.push(q(x, o.compact ? 220 : 400))); }
  else if (d.context?.length) { lines.push("In the author's words (no explicit reason given):"); d.context.slice(0, o.compact ? 1 : 2).forEach((x) => lines.push(q(x, o.compact ? 220 : 400))); }
  else lines.push("Why: no reason was written down for this change.");
  if (d.rejected.length) { lines.push("Rejected:"); d.rejected.slice(0, o.compact ? 1 : 3).forEach((x) => lines.push(q(x, o.compact ? 200 : 400))); }
  if (d.constraints.length) { lines.push("Asks of later changes:"); d.constraints.slice(0, o.compact ? 2 : 4).forEach((x) => lines.push(q(x, o.compact ? 200 : 400))); }
  if (d.stance && d.stanceQuote) lines.push(`Stance: ${d.stance}. ${q(d.stanceQuote, 160)}`);
  if (d.revertedBy) lines.push(`⚠ Later reverted by ${d.revertedBy.slice(0, 7)}.`);
  if (d.reverts) lines.push(`This reverts ${d.reverts.slice(0, 7)}.`);
  return lines.join("\n");
}

export function renderWhy(a: WhyAnswer): string {
  const out: string[] = [];
  if (a.commit) {
    const l = a.lines[0];
    out.push(`## Why ${a.commit.sha.slice(0, 7)}: ${a.commit.subject}`);
    out.push(l.decision ? renderDecision(l.decision) : `No reason was written down. ${a.commit.author}, ${day(a.commit.at)}.${a.commit.body ? "\n" + clip(a.commit.body, 600) : ""}`);
    return out.join("\n");
  }
  out.push(`## Why ${a.file}${a.range ? `:${a.range[0]}${a.range[1] !== a.range[0] ? "-" + a.range[1] : ""}` : ""}`);
  if (a.uncommitted) out.push("Some of these lines are not committed yet, so they have no history.");
  if (!a.lines.length && !a.uncommitted) out.push("No history found for this file.");
  for (const l of a.lines) {
    const where = l.lines[0] ? (l.lines[1] !== l.lines[0] ? `Lines ${l.lines[0]}-${l.lines[1]}` : `Line ${l.lines[0]}`) : "Change";
    const past = l.hops ? ` (looked past ${l.hops} formatting/move commit${l.hops > 1 ? "s" : ""})` : "";
    out.push("");
    out.push(`### ${where}: ${l.sha.slice(0, 7)}, ${l.author}, ${ago(l.at)}${past}`);
    out.push(l.decision ? renderDecision(l.decision, { compact: a.lines.length > 2 }) : `"${l.subject}". No reason was written down for this change.`);
  }
  if (a.related.length) {
    out.push("", "### Other decisions about this file");
    a.related.forEach((d) => out.push(renderDecision(d, { compact: true })));
  }
  return out.join("\n");
}

/** A rule as text. Briefs for agents and shared files leave out Ctrl+Why's internal id ({r…}), which only the CLI needs. */
export function renderRule(r: Rule, withEvidence = false, withId = true): string {
  const scope = r.paths.length ? ` [${r.paths.join(", ")}]` : "";
  const stats = r.status === "accepted" && (r.stats.before || r.stats.after || r.stats.sessionsSince)
    ? ` (mistake seen ${r.stats.before}× before; ${r.stats.after}× in ${r.stats.sessionsSince} sessions since)` : "";
  const lines = [`- ${r.text}${scope}${stats}${withId ? ` {${r.id}}` : ""}`];
  if (r.why) lines.push(`  Why: ${clip(r.why, 240)}`);
  if (withEvidence) for (const e of r.evidence.slice(0, 3)) lines.push(`  Evidence (${e.kind}, ${day(e.at)}): "${clip(e.quote, 200)}"`);
  return lines.join("\n");
}

export function renderContext(c: ContextAnswer): string {
  const out: string[] = [`## Before you change ${c.files.length === 1 ? c.files[0] : c.files.length + " files"}`];
  if (c.rules.length) { out.push("", "### Rules for this repository (accepted by the team)"); c.rules.forEach((r) => out.push(renderRule(r))); }
  if (c.decisions.length) {
    out.push("", "### Decisions that shaped this code");
    c.decisions.forEach((d) => out.push("", renderDecision(d, { compact: true })));
  }
  if (c.reverts.length) { out.push("", "### Reverted here before"); c.reverts.forEach((r) => out.push(`- ${r.sha.slice(0, 7)} ${r.subject} (${day(r.at)})`)); }
  if (c.coupled.length) {
    out.push("", "### Usually changes together");
    c.coupled.forEach((x) => out.push(`- ${x.file} → ${x.with} (${x.together} of ${x.total} changes)`));
  }
  if (c.experts.length) {
    out.push("", "### Who knows this code");
    c.experts.forEach((e) => out.push(`- ${e.file}: ${e.people.map(([n, k]) => `${n} (${k})`).join(", ")}`));
  }
  if (out.length === 1) out.push("Nothing recorded about these files yet: no decisions, rules or reverts.");
  return out.join("\n");
}

export function renderSearch(query: string, hits: SearchHit[]): string {
  if (!hits.length) return `No decisions, rules or commits match "${query}".`;
  const out = [`## "${query}": ${hits.length} result${hits.length > 1 ? "s" : ""}`];
  for (const h of hits) {
    out.push("");
    if (h.decision) out.push(renderDecision(h.decision, { compact: true }));
    else if (h.rule) out.push(`Rule (${h.rule.status}):\n${renderRule(h.rule)}`);
    else if (h.commit) out.push(`Commit ${h.commit.sha.slice(0, 7)} "${h.commit.subject}" by ${h.commit.author}, ${day(h.commit.at)}. No reason recorded.`);
  }
  return out.join("\n");
}

export function renderHistory(target: string, ds: Decision[]): string {
  if (!ds.length) return `No recorded decisions touch ${target}.`;
  return [`## Decisions about ${target}, newest first`, ...ds.map((d) => "\n" + renderDecision(d, { compact: true }))].join("\n");
}

export function renderSessions(list: SessionSummary[]): string {
  if (!list.length) return "No agent sessions recorded yet. Run `ctrlwhy connect claude` so Claude Code reports its sessions.";
  return ["## Recent agent sessions", ...list.map((s) => `- ${day(s.startedAt)} ${s.agent} ${s.id.slice(0, 8)}: ${s.edits} edits, ${s.commands} commands, ${s.failures} failures, ${s.corrections} corrections${s.learned.length ? `, proposed ${s.learned.length} rule${s.learned.length === 1 ? "" : "s"}` : ""}`)].join("\n");
}
