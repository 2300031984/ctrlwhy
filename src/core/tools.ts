// The questions an agent can ask Ctrl+Why, with their JSON Schemas, and the code that answers them. The MCP server
// serves these; `tools()` hands them to any other agent framework.
import { check, renderCheck } from "./guard";
import { upsertRule } from "./learn";
import type { Memory } from "./memory";
import { renderContext, renderDecision, renderHistory, renderRule, renderSearch, renderWhy } from "./render";
import { VERSION, clip } from "./util";

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: { type: "object"; properties: Record<string, unknown>; required?: string[] };
  annotations: { title: string; readOnlyHint: boolean; destructiveHint?: boolean };
}

export interface AgentTool {
  name: string;
  description: string;
  /** JSON Schema of the arguments, as OpenAI-style function calling, the AI SDK and MCP all take it. */
  parameters: ToolDefinition["inputSchema"];
  /** False for the two tools that write to the memory (remember, record_decision). */
  readOnly: boolean;
  /** Answers in Markdown, ready to hand back to the model. Bad arguments come back as text, not as a throw. */
  run(args: Record<string, unknown>): Promise<string>;
}

const str = { type: "string" };
export const TOOLS: ToolDefinition[] = [
  {
    name: "context",
    description: "Briefing before you change files: accepted team rules, the decisions that shaped this code with their exact reasons and constraints, past reverts, files that usually change together, and who knows the code. Call it before editing.",
    inputSchema: { type: "object", properties: { files: { type: "array", items: str, description: "Files or folders you are about to change (repo-relative or absolute)." }, task: { ...str, description: "What you are about to do, in a sentence (improves relevance)." } }, required: ["files"] },
    annotations: { readOnlyHint: true, title: "Context before editing" },
  },
  {
    name: "why",
    description: "Why is this code the way it is? Traces lines through git blame (past formatting/move commits) to the decision, pull request and exact reasons. Use it before changing or deleting code that looks odd. Give a file and line(s), or a commit.",
    inputSchema: { type: "object", properties: { file: str, line: { type: "integer", minimum: 1 }, end_line: { type: "integer", minimum: 1 }, commit: { ...str, description: "A commit sha or ref instead of a file." } } },
    annotations: { readOnlyHint: true, title: "Why is this here" },
  },
  {
    name: "search",
    description: "Search the repository's decisions, rules and commit history (e.g. 'why we dropped redis', 'auth token refresh'). Returns decisions with exact quoted reasons.",
    inputSchema: { type: "object", properties: { query: str, limit: { type: "integer", minimum: 1, maximum: 25 } }, required: ["query"] },
    annotations: { readOnlyHint: true, title: "Search memory" },
  },
  {
    name: "history",
    description: "The decisions that touched a file or folder, newest first, with their reasons.",
    inputSchema: { type: "object", properties: { path: str, limit: { type: "integer", minimum: 1, maximum: 40 } }, required: ["path"] },
    annotations: { readOnlyHint: true, title: "Decision history" },
  },
  {
    name: "check",
    description: "Check the working-tree changes (or a given unified diff) against recorded decisions and team rules: code or dependencies being brought back after a decision removed them, rule violations, constraints. Call before committing.",
    inputSchema: { type: "object", properties: { diff: { ...str, description: "Unified diff to check; defaults to `git diff HEAD`." }, staged: { type: "boolean" } } },
    annotations: { readOnlyHint: true, title: "Check changes" },
  },
  {
    name: "remember",
    description: "Save a lasting rule for this repository. If the user asked for it (\"always…\", \"never…\", \"remember that…\"), pass their exact words in user_said and it is accepted at once; otherwise it is proposed for the user to accept.",
    inputSchema: { type: "object", properties: { rule: { ...str, description: "The rule, short and imperative." }, why: str, paths: { type: "array", items: str, description: "Globs it applies to, e.g. src/db/**. Omit for the whole repo." }, user_said: { ...str, description: "The user's exact words asking for this, if they did." }, forbid: { ...str, description: "Optional regex: added lines matching it break the rule." } }, required: ["rule"] },
    annotations: { readOnlyHint: false, destructiveHint: false, title: "Remember a rule" },
  },
  {
    name: "explain_commit",
    description: "Everything written about one commit: message, pull request description, reviews, comments, linked issues, and the diff. Read it, then call record_decision to store the decision with exact quotes.",
    inputSchema: { type: "object", properties: { commit: str }, required: ["commit"] },
    annotations: { readOnlyHint: true, title: "Read a commit closely" },
  },
  {
    name: "record_decision",
    description: "Record the decision behind a commit after reading it with explain_commit. why/rejected/constraints must be exact quotes from what people wrote; quotes not found in the sources are dropped.",
    inputSchema: { type: "object", properties: { commit: str, title: str, why: { type: "array", items: str }, rejected: { type: "array", items: str }, constraints: { type: "array", items: str }, summary: { ...str, description: "Optional one-line plain summary (stored as yours, not a quote)." } }, required: ["commit", "title", "why"] },
    annotations: { readOnlyHint: false, destructiveHint: false, title: "Record a decision" },
  },
  {
    name: "rules",
    description: "List the team's rules for this repository (accepted by default; 'proposed' shows ones learned from sessions awaiting the user).",
    inputSchema: { type: "object", properties: { status: { type: "string", enum: ["accepted", "proposed", "all"] } } },
    annotations: { readOnlyHint: true, title: "Team rules" },
  },
  {
    name: "status",
    description: "What Ctrl+Why knows about this repository: commits read, decisions found, pull requests fetched, rules, last sync.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true, title: "Memory status" },
  },
];

type Json = Record<string, unknown>;

/** Runs one tool on a repository's memory. */
export async function callTool(m: Memory, name: string, a: Json): Promise<{ text: string; isError?: boolean }> {
  switch (name) {
    case "context": {
      const files = Array.isArray(a.files) ? (a.files as string[]) : typeof a.files === "string" ? [a.files as string] : [];
      if (!files.length) return { text: "Give the files you are about to change in `files`.", isError: true };
      return { text: renderContext(m.context({ files, task: a.task as string | undefined })) };
    }
    case "why":
      if (!a.file && !a.commit) return { text: "Give `file` (and `line`), or `commit`.", isError: true };
      return { text: renderWhy(await m.why({ file: a.file as string, line: a.line as number, endLine: a.end_line as number, commit: a.commit as string })) };
    case "search":
      return { text: renderSearch(String(a.query || ""), m.search(String(a.query || ""), Math.min(25, Number(a.limit) || 8))) };
    case "history":
      return { text: renderHistory(String(a.path), m.history(String(a.path), Number(a.limit) || 12)) };
    case "check":
      return { text: renderCheck(await check(m, { diff: a.diff as string | undefined, staged: Boolean(a.staged) })) };
    case "remember": {
      const said = String(a.user_said || "").trim();
      const { rule, created } = upsertRule(m.store, {
        text: String(a.rule || "").trim(), why: a.why ? String(a.why) : undefined, paths: Array.isArray(a.paths) ? (a.paths as string[]) : [],
        origin: said ? "user" : "agent", status: said ? "accepted" : "proposed", forbid: a.forbid ? String(a.forbid) : undefined,
        evidence: [{ kind: said ? "user" : "agent", quote: said || String(a.rule), at: new Date().toISOString() }],
      });
      if (!rule.text) return { text: "Give the rule in `rule`.", isError: true };
      return { text: `${created ? "Saved" : "Strengthened the existing rule"} (${rule.status}):\n${renderRule(rule)}${rule.status === "proposed" ? "\nIt is proposed; the user accepts it with `ctrlwhy rules accept " + rule.id + "` or in the Ctrl+Why panel." : ""}` };
    }
    case "explain_commit": {
      const e = await m.explainCommit(String(a.commit));
      const parts = [`## ${e.commit.sha.slice(0, 7)} ${e.commit.subject}`, `Author: ${e.commit.author}, ${e.commit.at}`, "", "### Commit message", e.commit.body || "(no body)"];
      if (e.pr) {
        parts.push("", `### Pull request #${e.pr.number}: ${e.pr.title} (${e.pr.url})`, `By ${e.pr.user}${e.pr.mergedBy ? `, merged by ${e.pr.mergedBy}` : ""}`, e.pr.body || "(no description)");
        for (const r of e.pr.reviews.filter((x) => x.body)) parts.push("", `Review by ${r.user} (${r.state}):`, clip(r.body, 1500));
        for (const c of e.pr.comments.slice(0, 30)) parts.push("", `Comment by ${c.user}${c.path ? ` on ${c.path}` : ""}:`, clip(c.body, 1200));
        for (const i of e.pr.issues) parts.push("", `### Linked issue #${i.number}: ${i.title}`, clip(i.body, 2000));
      }
      parts.push("", "### Files", e.stat, "", "### Diff (may be truncated)", "```diff", e.patch, "```");
      if (e.decision) parts.push("", "### What Ctrl+Why already recorded", renderDecision(e.decision));
      return { text: parts.join("\n") };
    }
    case "record_decision": {
      const r = await m.recordDecision({ commit: String(a.commit), title: String(a.title || ""), why: a.why as string[], rejected: a.rejected as string[], constraints: a.constraints as string[], summary: a.summary as string });
      return { text: `Recorded:\n${renderDecision(r.decision)}${r.dropped.length ? `\n\nDropped ${r.dropped.length} quote(s) not found word for word in the commit, pull request, reviews or issues:\n${r.dropped.map((d) => `- ${clip(d, 160)}`).join("\n")}` : ""}` };
    }
    case "rules": {
      const want = String(a.status || "accepted");
      const rules = m.store.rules().filter((r) => want === "all" || r.status === want);
      return { text: rules.length ? rules.map((r) => renderRule(r, true)).join("\n") : `No ${want === "all" ? "" : want + " "}rules yet.` };
    }
    case "status": {
      const s = m.state();
      const rules = m.store.rules();
      return { text: [`Repository: ${m.root}`, `Commits read: ${s.commits}; decisions: ${s.decisions}; pull requests fetched: ${s.github?.prsFetched || 0}`, `Rules: ${rules.filter((r) => r.status === "accepted").length} accepted, ${rules.filter((r) => r.status === "proposed").length} proposed`, `Last sync: ${s.lastSync || "never"}${s.github?.note ? `\nGitHub: ${s.github.note}` : ""}`, `Ctrl+Why ${VERSION}`].join("\n") };
    }
    default:
      return { text: `Unknown tool ${name}`, isError: true };
  }
}

/**
 * Ctrl+Why as tools for your own agent. Read-only unless `write` is true.
 */
export function tools(m: Memory, o: { write?: boolean } = {}): AgentTool[] {
  return TOOLS.filter((t) => o.write || t.annotations.readOnlyHint).map((t) => ({
    name: t.name,
    description: t.description,
    parameters: t.inputSchema,
    readOnly: t.annotations.readOnlyHint,
    run: async (args) => {
      try { return (await callTool(m, t.name, args || {})).text; } catch (e) { return `Ctrl+Why could not answer: ${(e as Error).message}`; }
    },
  }));
}
