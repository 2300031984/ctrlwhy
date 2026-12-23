// The local memory for one repository, in ~/.ctrlwhy/repos/<repoId>. Several processes share it (the CLI, the MCP
// server, Claude Code hooks and the editor), so every write is atomic and under a lock, and every read notices
// when another process changed a file.
import * as fs from "node:fs";
import * as path from "node:path";
import type { CommitMeta } from "./git";
import type { PullRequest } from "./reader";
import type { Decision, FileIndex, RepoState, Rule, SessionEvent, SessionSummary } from "./types";
import { appendLine, ctrlwhyHome, ensureDir, readJson, readLines, withLock, writeJsonAtomic } from "./util";

export const STORE_VERSION = 1;

interface Cached<T> { mtime: number; value: T }

export class Store {
  readonly dir: string;
  private cache = new Map<string, Cached<unknown>>();

  constructor(readonly repoId: string) {
    this.dir = path.join(ctrlwhyHome(), "repos", repoId);
    ensureDir(this.dir);
  }

  file(name: string): string { return path.join(this.dir, name); }

  private load<T>(name: string, fallback: T): T {
    const f = this.file(name);
    let mtime = 0;
    try { mtime = fs.statSync(f).mtimeMs; } catch { return fallback; }
    const hit = this.cache.get(name) as Cached<T> | undefined;
    if (hit && hit.mtime === mtime) return hit.value;
    const value = readJson<T>(f, fallback);
    this.cache.set(name, { mtime, value });
    return value;
  }

  private save(name: string, value: unknown): void {
    writeJsonAtomic(this.file(name), value);
    try { this.cache.set(name, { mtime: fs.statSync(this.file(name)).mtimeMs, value }); } catch { /* ignore */ }
  }

  lock<T>(fn: () => T): T { return withLock(this.dir, fn); }

  // ------------------------------------------------------------ state
  state(): RepoState | null { return this.load<RepoState | null>("state.json", null); }
  saveState(s: RepoState): void { this.save("state.json", s); }

  // ------------------------------------------------------------ commits and decisions
  commits(): Record<string, CommitMeta> { return this.load("commits.json", {}); }
  saveCommits(c: Record<string, CommitMeta>): void { this.save("commits.json", c); }

  decisions(): Record<string, Decision> { return this.load("decisions.json", {}); }
  saveDecisions(d: Record<string, Decision>): void { this.save("decisions.json", d); }

  fileIndex(): FileIndex { return this.load<FileIndex>("fileindex.json", { decisions: {}, coupled: {}, experts: {}, reverts: {} }); }
  saveFileIndex(i: FileIndex): void { this.save("fileindex.json", i); }

  /** Commit sha -> the decision that explains it. */
  bySha(): Record<string, string> { return this.load("bysha.json", {}); }
  saveBySha(m: Record<string, string>): void { this.save("bysha.json", m); }

  // ------------------------------------------------------------ pull requests fetched from GitHub
  pr(n: number): PullRequest | null { return readJson<PullRequest | null>(this.file(path.join("prs", `${n}.json`)), null); }
  savePr(pr: PullRequest): void { writeJsonAtomic(this.file(path.join("prs", `${pr.number}.json`)), pr); }
  prNumbers(): number[] {
    try { return fs.readdirSync(this.file("prs")).map((f) => Number(f.replace(/\.json$/, ""))).filter(Number.isFinite); } catch { return []; }
  }

  // ------------------------------------------------------------ rules
  rules(): Rule[] { return this.load<Rule[]>("rules.json", []); }
  saveRules(r: Rule[]): void { this.save("rules.json", r); }

  // ------------------------------------------------------------ agent sessions
  sessions(): SessionSummary[] { return this.load<SessionSummary[]>("sessions.json", []); }
  saveSessions(s: SessionSummary[]): void { this.save("sessions.json", s.slice(-500)); }
  sessionFile(id: string): string { return this.file(path.join("sessions", `${id.replace(/[^\w.-]/g, "_")}.jsonl`)); }
  appendEvent(id: string, e: SessionEvent): void { appendLine(this.sessionFile(id), e); }
  events(id: string): SessionEvent[] { return readLines<SessionEvent>(this.sessionFile(id)); }

  /** Which files a session has already been briefed on, so hooks brief each file once. */
  briefed(id: string): Set<string> {
    return new Set(readJson<string[]>(this.file(path.join("sessions", `${id.replace(/[^\w.-]/g, "_")}.briefed.json`)), []));
  }
  markBriefed(id: string, files: string[]): void {
    const f = this.file(path.join("sessions", `${id.replace(/[^\w.-]/g, "_")}.briefed.json`));
    const set = this.briefed(id);
    files.forEach((x) => set.add(x));
    writeJsonAtomic(f, [...set].slice(-2000));
  }

  /** Wipe everything Ctrl+Why knows about this repository (the user asked for it). */
  reset(): void {
    this.cache.clear();
    fs.rmSync(this.dir, { recursive: true, force: true });
    ensureDir(this.dir);
  }
}

export function listStores(): Array<{ repoId: string; state: RepoState | null }> {
  const root = path.join(ctrlwhyHome(), "repos");
  try {
    return fs.readdirSync(root).map((id) => ({ repoId: id, state: readJson<RepoState | null>(path.join(root, id, "state.json"), null) }));
  } catch { return []; }
}
