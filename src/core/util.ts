// Small shared helpers: where Ctrl+Why keeps things, safe file writes across processes, and text handling.
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

declare const __CTRLWHY_VERSION__: string;
export const VERSION: string = typeof __CTRLWHY_VERSION__ !== "undefined" ? __CTRLWHY_VERSION__ : "0.0.0-dev";

/** How the site it lives on writes it: "PR #7" on GitHub, "MR !7" on GitLab. */
export function prRef(d: { pr?: number; url?: string }): string {
  return /\/merge_requests\/\d/.test(d.url || "") ? `MR !${d.pr}` : `PR #${d.pr}`;
}

/** An environment setting: CTRLWHY_<name>, or the AVETH_<name> that older versions read. */
export function envVar(name: string): string | undefined {
  return process.env[`CTRLWHY_${name}`] || process.env[`AVETH_${name}`] || undefined;
}

/** Where the memory lives: ~/.ctrlwhy, or ~/.aveth when an older version already keeps it there. */
export function ctrlwhyHome(): string {
  const set = envVar("HOME");
  if (set) return set;
  const home = path.join(os.homedir(), ".ctrlwhy");
  const old = path.join(os.homedir(), ".aveth");
  return !fs.existsSync(home) && fs.existsSync(old) ? old : home;
}

export function sha1(text: string): string {
  return crypto.createHash("sha1").update(text).digest("hex");
}

export function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}

export function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  } catch {
    return fallback;
  }
}

/** Write JSON so that a reader in another process never sees half a file. */
export function writeJsonAtomic(file: string, data: unknown): void {
  ensureDir(path.dirname(file));
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data), "utf8");
  for (let attempt = 0; ; attempt++) {
    try {
      fs.renameSync(tmp, file);
      return;
    } catch (err) {
      // Windows refuses a rename while another process has the target open; it frees up within moments.
      if (attempt >= 20) {
        try { fs.unlinkSync(tmp); } catch { /* ignore */ }
        throw err;
      }
      sleepSync(25 + attempt * 10);
    }
  }
}

export function appendLine(file: string, data: unknown): void {
  ensureDir(path.dirname(file));
  fs.appendFileSync(file, JSON.stringify(data) + "\n", "utf8");
}

export function readLines<T>(file: string): T[] {
  let text = "";
  try { text = fs.readFileSync(file, "utf8"); } catch { return []; }
  const out: T[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line) as T); } catch { /* a torn last line from a crash: skip it */ }
  }
  return out;
}

export function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** One writer at a time per repository store, across the CLI, the MCP server, hooks and the editor. */
export function withLock<T>(dir: string, fn: () => T): T {
  ensureDir(dir);
  const lock = path.join(dir, ".lock");
  const started = Date.now();
  let fd: number | null = null;
  while (fd === null) {
    try {
      fd = fs.openSync(lock, "wx");
    } catch {
      try {
        const age = Date.now() - fs.statSync(lock).mtimeMs;
        if (age > 30_000) { fs.unlinkSync(lock); continue; } // left behind by a crashed process
      } catch { /* the lock just went away */ }
      if (Date.now() - started > 8_000) throw new Error("Ctrl+Why store is busy (lock held by another process)");
      sleepSync(40);
    }
  }
  try {
    return fn();
  } finally {
    try { fs.closeSync(fd); } catch { /* ignore */ }
    try { fs.unlinkSync(lock); } catch { /* ignore */ }
  }
}

export function toPosix(p: string): string {
  return p.replace(/\\/g, "/");
}

export function clip(text: string, max: number): string {
  const t = text.trim();
  return t.length <= max ? t : t.slice(0, max - 1).trimEnd() + "…";
}

export function words(text: string): string[] {
  return text.split(/\s+/).filter(Boolean);
}

export function ago(iso: string, now = Date.now()): string {
  const ms = now - new Date(iso).getTime();
  if (!Number.isFinite(ms)) return "";
  const day = 86_400_000;
  if (ms < 3_600_000) return `${Math.max(1, Math.round(ms / 60_000))} min ago`;
  if (ms < day) return `${Math.round(ms / 3_600_000)} h ago`;
  if (ms < 30 * day) return `${Math.round(ms / day)} days ago`;
  if (ms < 365 * day) return `${Math.round(ms / (30 * day))} months ago`;
  const years = ms / (365 * day);
  return `${years < 2 ? years.toFixed(1) : Math.round(years)} years ago`;
}

export function day(iso: string): string {
  return (iso || "").slice(0, 10);
}

// ---------------------------------------------------------------- matching quotes back to their source

const SUBS: Record<string, string> = {
  "‘": "'", "’": "'", "‛": "'", "′": "'", "“": '"', "”": '"',
  "–": "-", "—": "-", "−": "-", " ": " ", "…": "...",
};
const DROP = new Set(["*", "_", "`", "~"]);

/** Lowercased, typography-flattened text, and for each of its characters the index in the original. */
function normalized(text: string): { t: string; where: number[] } {
  const out: string[] = [];
  const where: number[] = [];
  let prevSpace = true;
  for (let i = 0; i < text.length; i++) {
    const raw = SUBS[text[i]] ?? text[i];
    for (const c of raw.normalize("NFKC")) {
      if (DROP.has(c)) continue;
      if (/\s/.test(c)) {
        if (prevSpace) continue;
        out.push(" "); where.push(i); prevSpace = true; continue;
      }
      out.push(c.toLowerCase()); where.push(i); prevSpace = false;
    }
  }
  while (out.length && out[out.length - 1] === " ") { out.pop(); where.pop(); }
  return { t: out.join(""), where };
}

const EDGE = " .,;:!?\"'()[]{}-";
function trimEdge(s: string): string {
  let a = 0, b = s.length;
  while (a < b && EDGE.includes(s[a])) a++;
  while (b > a && EDGE.includes(s[b - 1])) b--;
  return s.slice(a, b);
}

function similarity(a: string[], b: string[]): number {
  // Ratio of matching words in order (longest common subsequence), like difflib's ratio on word lists.
  const n = a.length, m = b.length;
  if (!n || !m) return 0;
  const dp = new Array(m + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    let prev = 0;
    for (let j = 1; j <= m; j++) {
      const tmp = dp[j];
      dp[j] = a[i - 1] === b[j - 1] ? prev + 1 : Math.max(dp[j], dp[j - 1]);
      prev = tmp;
    }
  }
  return (2 * dp[m]) / (n + m);
}

export const MIN_QUOTE_WORDS = 3;

/** The original span of `text` that `quote` copies (allowing typography, case and up to ~10% word drift), or null. */
export function locate(quote: string, text: string): string | null {
  const q = trimEdge(normalized(quote || "").t);
  if (!q) return null;
  const { t, where } = normalized(text || "");
  const at = t.indexOf(q);
  if (at >= 0) return text.slice(where[at], where[at + q.length - 1] + 1).trim();
  const qw = q.split(" ").map(trimEdge).filter(Boolean);
  if (qw.length < MIN_QUOTE_WORDS) return null;
  const spans: Array<[number, number]> = [];
  const re = /\S+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(t))) spans.push([m.index, m.index + m[0].length]);
  const tw = spans.map(([a, b]) => trimEdge(t.slice(a, b)));
  let best = 0;
  let bestAt: [number, number] | null = null;
  for (const size of [qw.length, qw.length - 1, qw.length + 1]) {
    if (size < MIN_QUOTE_WORDS || size > tw.length) continue;
    for (let s = 0; s + size <= tw.length; s++) {
      const r = similarity(qw, tw.slice(s, s + size));
      if (r > best) { best = r; bestAt = [s, size]; }
    }
  }
  if (best >= 0.9 && bestAt) {
    const [s, size] = bestAt;
    const a = spans[s][0], b = spans[s + size - 1][1] - 1;
    return trimEdge(text.slice(where[a], where[b] + 1)).trim();
  }
  return null;
}

// ---------------------------------------------------------------- globs

/** A small glob matcher for rule scopes: `**`, `*`, `?` and `{a,b}`, matched against posix relative paths. */
export function globToRegExp(glob: string): RegExp {
  let g = toPosix(glob.trim()).replace(/^\.\//, "");
  if (!/[*?{]/.test(g) && !/\.[a-z0-9]+$/i.test(g.split("/").pop() || "")) g = g.replace(/\/?$/, "/**"); // a folder
  let re = "";
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === "*") {
      if (g[i + 1] === "*") { re += ".*"; i++; if (g[i + 1] === "/") i++; }
      else re += "[^/]*";
    } else if (c === "?") re += "[^/]";
    else if (c === "{") {
      const end = g.indexOf("}", i);
      if (end > i) { re += "(?:" + g.slice(i + 1, end).split(",").map(escapeRe).join("|") + ")"; i = end; }
      else re += "\\{";
    } else re += escapeRe(c);
  }
  return new RegExp("^" + re + "$", "i");
}

export function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
}

export function matchesAny(file: string, globs: string[]): boolean {
  const f = toPosix(file);
  return globs.some((g) => globToRegExp(g).test(f));
}

/** Where a path really is, through any links on the way. The file itself does not have to exist yet. */
export function realPath(p: string): string {
  const rest: string[] = [];
  for (let at = path.resolve(p); ; at = path.dirname(at)) {
    try { return path.join(fs.realpathSync.native(at), ...rest); } catch { if (path.dirname(at) === at) return p; rest.unshift(path.basename(at)); }
  }
}
