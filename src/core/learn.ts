// Learning from what coding agents actually did in this repository: the commands that failed and the ones that
// fixed them, and what the developer had to correct. Every proposed rule carries the exact evidence, nothing is
// served to an agent until a person accepts it, and Ctrl+Why then counts whether the mistake comes back.
import * as path from "node:path";
import type { Store } from "./store";
import type { Evidence, Rule, SessionEvent, SessionSummary } from "./types";
import { tokens } from "./search";
import { clip, sha1, toPosix } from "./util";

// ---------------------------------------------------------------- what the developer said

const CORRECTION_START = /^\W*(?:no\b|nope\b|wrong\b|stop\b|don'?t\b|do not\b|never\b|always\b|instead\b|actually\b|please (?:don'?t|do not|stop|always|never|use)|that'?s (?:wrong|not)|not like that|undo|revert (?:that|this|it)|why did you|i (?:said|told you|asked)|you (?:should|shouldn'?t|need to|must|forgot)|use \S+ (?:not|instead))/i;
const CORRECTION_ANY = /\b(?:i told you|i already said|not what i asked|you broke|don'?t touch|do not touch|never (?:use|touch|edit|change|commit|push|run|add|delete)|always (?:use|run|add|check|keep)|stop (?:using|doing|adding|changing|creating)|we don'?t use|we use \S+ (?:not|instead)|in this (?:repo|project|codebase),? we)\b/i;
const DURABLE = /\b(?:always|never|don'?t|do not|stop|instead|use|avoid|prefer|must|should|keep|only)\b/i;

export function isCorrection(prompt: string): boolean {
  const p = " " + String(prompt || "").trim();
  return p.length < 1200 && (CORRECTION_START.test(p.trim()) || CORRECTION_ANY.test(p)) && DURABLE.test(p);
}

/** The sentences of a correction that say what to do, as the developer said them. */
export function correctionText(prompt: string): string {
  const sentences = String(prompt).replace(/\s+/g, " ").trim().split(/(?<=[.!?])\s+/);
  const keep = sentences.filter((s) => DURABLE.test(s) || CORRECTION_ANY.test(s));
  return clip((keep.length ? keep : sentences).slice(0, 3).join(" "), 320);
}

// ---------------------------------------------------------------- what the commands were for

const INTENTS: Array<[string, RegExp]> = [
  ["typecheck", /\b(?:tsc\b.*--noEmit|typecheck|type-check|mypy|pyright|vue-tsc)\b/i],
  ["test", /(?<![.*/\\\w])(?:test|tests|jest|vitest|pytest|mocha|ava|tap|go test|cargo test|rspec|phpunit|unittest|playwright test|cypress run)\b/i],
  ["lint", /\b(?:lint|eslint|ruff|flake8|pylint|clippy|golangci|stylelint|biome check)\b/i],
  ["format", /\b(?:prettier|black|fmt|format|biome format|isort)\b/i],
  ["build", /\b(?:build|tsc|webpack|vite build|rollup|esbuild|cargo build|go build|make|gradle|mvn package|next build)\b/i],
  ["install", /\b(?:install|npm i\b|pnpm i\b|pnpm add|yarn add|yarn\s*$|pip install|poetry add|uv add|uv sync|bundle install|go get|cargo add)\b/i],
  ["migrate", /\b(?:migrat\w*|alembic|prisma migrate|knex migrate|rails db)\b/i],
  ["run", /\b(?:dev|start|serve|run)\b/i],
];
const USAGE_ERROR = /not found|not recognized|unknown (?:command|option|script|flag)|missing script|no such file|cannot find module|ENOENT|command not found|is not installed|no tests? found|did you mean|unrecognized|invalid (?:option|argument|choice)|no such option|module ?not ?found|not a git repository|unable to resolve|could not determine executable|requires? (?:node|python) |unsupported engine|is not a valid|could not find a version/i;

// Commands that only look around (read a file, list a folder, search, show the scripts) do no job, so they are never
// "the command that worked" for a failed one, however much they mention tests.
const LOOK = /^(?:cd|cat|type|ls|dir|find|fd|grep|egrep|rg|ag|head|tail|less|more|tree|pwd|echo|printf|which|where|whereis|stat|file|wc|sort|uniq|jq|git (?:status|log|diff|show|branch|remote|ls-files|grep|blame|rev-parse)|npm (?:run|ls|list|view|info|config|help|-v|--version)|pnpm (?:run|ls|list)|yarn (?:run|list|info)|node (?:-v|--version)|get-childitem|gci|get-content|gc|select-string|sls|test-path|resolve-path|get-item|get-location|write-output|write-host|out-host)(?:\s|$)/i;
export function isLookAround(cmd: string): boolean {
  const parts = String(cmd || "").split(/\s*(?:&&|\|\||;|\|)\s*/).map((x) => x.trim()).filter(Boolean);
  return parts.length > 0 && parts.every((x) => LOOK.test(x) && !/^npm run \S/i.test(x) && !/^(?:pnpm|yarn) run \S/i.test(x));
}

export function intentOf(cmd: string): string {
  for (const [name, re] of INTENTS) if (re.test(cmd)) return name;
  return (cmd.trim().split(/\s+/)[0] || "run").replace(/^\.\//, "");
}

/** The command itself, without the parts agents add for reading its output: `cd x &&`, `2>&1`, `| tail -n 40`. */
export function normalizeCommand(cmd: string): string {
  let c = String(cmd || "").replace(/\s+/g, " ").trim();
  c = c.replace(/^(?:cd (?:"[^"]*"|\S+) ?(?:&&|;) ?)+/, "");
  c = c.replace(/\s*\|\s*(?:tail|head|grep|egrep|cat|less|more|tee|sed|awk|cut|sort|uniq|wc|Select-Object|Select-String|Out-String|ForEach-Object)\b[^|]*$/i, "");
  for (let i = 0; i < 3; i++) c = c.replace(/\s*\|\s*(?:tail|head|grep|cat|tee|sed|awk|cut)\b[^|]*$/i, "");
  c = c.replace(/\s*\d?>&\d\b/g, "").replace(/\s*\d?>\s*\/dev\/null\b/g, "").replace(/\s*\d?>\s*\$null\b/gi, "");
  return c.trim().slice(0, 300);
}

const RUNNER = /^(?:npm|npx|pnpm|yarn|bun|bunx|node|deno|python3?|py|pip3?|pytest|uv|poetry|pipenv|make|cargo|go|tsc|jest|vitest|mocha|mvn|gradle|gradlew|\.\/gradlew|dotnet|ruby|bundle|rake|rails|php|composer|turbo|nx|lerna)\b/;

/** For a command that "succeeded" only because its output was piped (`npm test | tail`): the line that shows it
 *  actually failed for a reason that is about the repository, if there is one. */
export function hiddenFailure(cmd: string, output: string): string | null {
  if (!RUNNER.test(normalizeCommand(cmd))) return null;
  const line = String(output || "").split("\n").slice(0, 80).find((l) => USAGE_ERROR.test(l));
  return line ? line.trim().slice(0, 300) : null;
}

// ---------------------------------------------------------------- recording a session

export function summary(store: Store, id: string, agent = "claude-code"): SessionSummary {
  return store.sessions().find((s) => s.id === id) || { id, agent, startedAt: new Date().toISOString(), edits: 0, commands: 0, failures: 0, corrections: 0, files: [], learned: [] };
}

export function record(store: Store, id: string, e: SessionEvent, agent = "claude-code"): void {
  const event = { ...e, text: e.text ? clip(e.text, 600) : undefined, error: e.error ? clip(e.error, 400) : undefined, command: e.command ? normalizeCommand(e.command) : undefined };
  store.appendEvent(id, event);
  store.lock(() => {
    const all = store.sessions();
    const s = all.find((x) => x.id === id) || { id, agent, startedAt: event.t, edits: 0, commands: 0, failures: 0, corrections: 0, files: [], learned: [] };
    if (event.type === "edit") { s.edits++; if (event.file && !s.files.includes(event.file) && s.files.length < 200) s.files.push(event.file); }
    if (event.type === "command") s.commands++;
    if (event.type === "failure") { s.failures++; if (event.command) s.commands++; }
    if (event.type === "prompt") s.corrections++;
    if (event.type === "end" || event.type === "stop") s.endedAt = event.t;
    store.saveSessions([...all.filter((x) => x.id !== id), s].sort((a, b) => a.startedAt.localeCompare(b.startedAt)));
  });
}

// ---------------------------------------------------------------- rules

export function ruleId(text: string): string {
  return "r" + sha1(text.toLowerCase().replace(/\W+/g, " ").trim()).slice(0, 6);
}

function similar(a: string, b: string): boolean {
  const x = new Set(tokens(a)), y = new Set(tokens(b));
  if (!x.size || !y.size) return false;
  let both = 0;
  for (const t of x) if (y.has(t)) both++;
  return both / Math.min(x.size, y.size) >= 0.75;
}

export interface NewRule { text: string; why?: string; paths?: string[]; topics?: string[]; origin: Rule["origin"]; evidence?: Evidence[]; status?: Rule["status"]; signature?: Rule["signature"]; forbid?: string }

/** Add a rule, or strengthen the one that already says this. Returns the rule and whether it is new. */
export function upsertRule(store: Store, n: NewRule): { rule: Rule; created: boolean } {
  return store.lock(() => {
    const rules = [...store.rules()];
    const now = new Date().toISOString();
    const same = rules.find((r) => r.status !== "rejected" && ((n.signature?.command && r.signature?.command === n.signature.command) || similar(r.text, n.text)));
    if (same) {
      const evidence = [...same.evidence, ...(n.evidence || [])].slice(-12);
      const stats = { ...same.stats };
      if (same.status === "accepted") { stats.after += 1; stats.lastSeen = now; } else stats.before += 1;
      const merged: Rule = { ...same, evidence, stats, paths: [...new Set([...same.paths, ...(n.paths || [])])].slice(0, 12) };
      if (n.status === "accepted" && same.status !== "accepted") { merged.status = "accepted"; merged.decidedAt = now; }
      store.saveRules(rules.map((r) => (r.id === same.id ? merged : r)));
      return { rule: merged, created: false };
    }
    let id = ruleId(n.text);
    while (rules.some((r) => r.id === id)) id = ruleId(n.text + Math.random());
    const rule: Rule = {
      id, text: clip(n.text, 400), why: n.why ? clip(n.why, 400) : undefined, paths: (n.paths || []).map(toPosix).slice(0, 12),
      topics: (n.topics || []).slice(0, 8), status: n.status || "proposed", origin: n.origin, evidence: (n.evidence || []).slice(0, 12),
      createdAt: now, decidedAt: n.status === "accepted" ? now : undefined, signature: n.signature, forbid: n.forbid,
      stats: { before: Math.max(1, (n.evidence || []).length ? 1 : 0), after: 0, sessionsSince: 0 },
    };
    if (rule.forbid) { try { new RegExp(rule.forbid); } catch { rule.forbid = undefined; } }
    store.saveRules([...rules, rule]);
    return { rule, created: true };
  });
}

export function setRule(store: Store, id: string, patch: Partial<Pick<Rule, "status" | "text" | "why" | "paths" | "topics" | "forbid">>): Rule | null {
  return store.lock(() => {
    const rules = [...store.rules()];
    const i = rules.findIndex((r) => r.id === id || r.id.startsWith(id));
    if (i < 0) return null;
    // Only what the caller gave changes. The app sends every field of its form, unset ones as undefined; those, and an
    // empty text, keep what the rule had (accepting a rule once wiped its text, scope and reason).
    const given = Object.fromEntries(Object.entries(patch).filter(([k, v]) => v !== undefined && v !== null && !(k === "text" && !String(v).trim()))) as typeof patch;
    if (given.status && !["proposed", "accepted", "rejected"].includes(given.status)) throw new Error(`Unknown rule status "${given.status}".`);
    const r = { ...rules[i], ...given };
    if (given.status && given.status !== rules[i].status) r.decidedAt = new Date().toISOString();
    if (given.paths) r.paths = given.paths.map(toPosix);
    rules[i] = r;
    store.saveRules(rules);
    return r;
  });
}

export function deleteRule(store: Store, id: string): boolean {
  return store.lock(() => {
    const rules = store.rules();
    const keep = rules.filter((r) => !(r.id === id || r.id.startsWith(id)));
    if (keep.length === rules.length) return false;
    store.saveRules(keep);
    return true;
  });
}

// ---------------------------------------------------------------- the learner

function scopeFor(files: string[]): string[] {
  const dirs = [...new Set(files.map((f) => toPosix(path.posix.dirname(toPosix(f)))).filter((d) => d && d !== "."))];
  return dirs.length && dirs.length <= 3 ? dirs.map((d) => `${d}/**`) : [];
}

/** Read one session's events and propose rules from what went wrong in it. Returns new rule ids. */
export function learnFromSession(store: Store, id: string, rel: (f: string) => string): string[] {
  const events = store.events(id);
  const learned: string[] = [];
  const at = (e: SessionEvent) => e.t;
  // The Stop hook runs after every reply, so read only what is new, and come back for a failure whose fix may
  // still be coming.
  const from = summary(store, id).processed || 0;
  let pending = events.length;

  // 1. A command failed for a reason that is about the repository, not the code, and a later one doing the same
  //    job worked: next time, use the one that works.
  events.forEach((e, i) => {
    if (i < from || e.type !== "failure" || !e.command || !e.error || !USAGE_ERROR.test(e.error)) return;
    const intent = intentOf(e.command);
    const fix = events.slice(i + 1, i + 15).find((x) => x.type === "command" && x.command && x.command !== e.command && !isLookAround(x.command) && intentOf(x.command) === intent);
    if (!fix || !fix.command) { if (events.length - i < 15) pending = Math.min(pending, i); return; }
    const firstLine = e.error.split("\n").find((l) => USAGE_ERROR.test(l)) || e.error.split("\n")[0];
    const { rule, created } = upsertRule(store, {
      text: `To ${intent === "run" ? "run it" : intent} in this repository, use \`${fix.command}\`, not \`${e.command}\`.`,
      why: `\`${e.command}\` failed with "${clip(firstLine, 160)}" and \`${fix.command}\` worked.`,
      topics: [intent], origin: "learned", signature: { command: e.command },
      evidence: [{ kind: "failure", quote: clip(firstLine, 200), detail: e.command, at: at(e), session: id }, { kind: "command", quote: fix.command, at: at(fix), session: id }],
    });
    if (created) learned.push(rule.id);
  });

  // 2. The developer corrected the agent in words that set a rule.
  events.forEach((e, i) => {
    if (i < from || e.type !== "prompt" || !e.text || !isCorrection(e.text)) return;
    const text = correctionText(e.text);
    const recentFiles = events.slice(Math.max(0, i - 20), i).filter((x) => x.type === "edit" && x.file).map((x) => rel(x.file!));
    const terms = [...new Set(tokens(text))].slice(0, 8);
    const { rule, created } = upsertRule(store, {
      text, paths: scopeFor(recentFiles), topics: terms.slice(0, 5), origin: "learned", signature: { terms },
      evidence: [{ kind: "correction", quote: text, at: at(e), session: id }],
    });
    if (created) learned.push(rule.id);
  });

  // 3. Did accepted rules hold? Count this session once for each, and each new repeat of the mistake it is about.
  store.lock(() => {
    const sessions = store.sessions();
    const s = sessions.find((x) => x.id === id);
    const counted = new Set(s?.counted || []);
    const checkedFrom = s?.checked || 0;
    const rules = [...store.rules()];
    let changed = false;
    for (const r of rules) {
      if (r.status !== "accepted" || !r.decidedAt) continue;
      const fresh = events.slice(checkedFrom).filter((e) => e.t > r.decidedAt!);
      if (!fresh.length) continue;
      if (!counted.has(r.id)) { r.stats = { ...r.stats, sessionsSince: r.stats.sessionsSince + 1 }; counted.add(r.id); changed = true; }
      const repeats = fresh.filter((e) => (r.signature?.command && e.type === "failure" && e.command === r.signature.command)
        || (r.signature?.terms?.length && e.type === "prompt" && e.text && isCorrection(e.text) && overlap(r.signature.terms, tokens(e.text)) >= 0.6)).length;
      if (repeats) { r.stats = { ...r.stats, after: r.stats.after + repeats, lastSeen: new Date().toISOString() }; changed = true; }
    }
    if (changed) store.saveRules(rules);
    if (s) {
      s.learned = [...new Set([...s.learned, ...learned])];
      s.processed = pending;
      s.checked = events.length;
      s.counted = [...counted];
      store.saveSessions(sessions);
    }
  });
  return learned;
}

function overlap(a: string[], b: string[]): number {
  if (!a.length) return 0;
  const set = new Set(b);
  return a.filter((t) => set.has(t)).length / a.length;
}
