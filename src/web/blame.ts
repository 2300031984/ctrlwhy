// `git blame` for one line, without git: it only needs the list of commits that touched a file and the file's text at
// some of them. Used by the web page, where the text comes from raw.githubusercontent.com.

export interface Version { sha: string; parents: string[] }

export interface History<V extends Version = Version> {
  /** Commits that touched the file, newest first, seen from `ref`. An empty page means there are no more. */
  commits(path: string, ref: string, page: number): Promise<V[]>;
  /** The file's text at a commit, or null when it was not there. */
  text(path: string, ref: string): Promise<string | null>;
  /** The name the file had before this commit, when the commit renamed it. */
  renamedFrom(sha: string, path: string): Promise<string | null>;
}

/** `newest` is the last commit that touched the file: a link to it keeps pointing at the same line. */
export interface Blamed<V> { commit: V; newest: V; path: string; line: number; text: string }

const key = (s: string) => s.replace(/\s+/g, "");
const split = (s: string) => s.replace(/\r\n?/g, "\n").split("\n");

const PAGE = 100;

interface Gap { at: number; from: [number, number]; to: [number, number] }

/** Where line `at` of `a` is in `b`, or the stretch of `b` that took its place. Spacing does not count. */
export function follow(a: string[], b: string[], at: number): { at: number } | { gap: Gap } {
  const A = a.map(key), B = b.map(key);
  let a0 = 0, a1 = A.length, b0 = 0, b1 = B.length;
  for (;;) {
    while (a0 < a1 && b0 < b1 && A[a0] === B[b0]) { if (a0 === at) return { at: b0 }; a0++; b0++; }
    while (a0 < a1 && b0 < b1 && A[a1 - 1] === B[b1 - 1]) { if (a1 - 1 === at) return { at: b1 - 1 }; a1--; b1--; }
    if (a0 >= a1 || b0 >= b1) break;
    // Lines that appear once on each side hold the two versions together. Keep the longest run that is in order.
    const count = new Map<string, [number, number, number, number]>();
    for (let i = a0; i < a1; i++) { const c = count.get(A[i]); if (c) c[0]++; else count.set(A[i], [1, i, 0, -1]); }
    for (let i = b0; i < b1; i++) { const c = count.get(B[i]); if (c) { c[2]++; c[3] = i; } }
    const pairs = [...count.values()].filter((c) => c[0] === 1 && c[2] === 1).map((c) => [c[1], c[3]] as const).sort((x, y) => x[0] - y[0]);
    const kept = inOrder(pairs);
    if (!kept.length) {
      const hit = common(A, B, a0, a1, b0, b1, at);
      if (hit >= 0) return { at: hit };
      break;
    }
    let lo: readonly [number, number] = [a0 - 1, b0 - 1], hi: readonly [number, number] = [a1, b1];
    for (const p of kept) {
      if (p[0] === at) return { at: p[1] };
      if (p[0] < at) lo = p; else { hi = p; break; }
    }
    a0 = lo[0] + 1; b0 = lo[1] + 1; a1 = hi[0]; b1 = hi[1];
  }
  return { gap: { at, from: [a0, a1], to: [b0, b1] } };
}

function inOrder(pairs: ReadonlyArray<readonly [number, number]>): Array<readonly [number, number]> {
  const ends: number[] = [], prev = new Array<number>(pairs.length).fill(-1);
  pairs.forEach((p, i) => {
    let lo = 0, hi = ends.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (pairs[ends[m]][1] < p[1]) lo = m + 1; else hi = m; }
    if (lo) prev[i] = ends[lo - 1];
    ends[lo] = i;
  });
  const out: Array<readonly [number, number]> = [];
  for (let i = ends.length ? ends[ends.length - 1] : -1; i >= 0; i = prev[i]) out.push(pairs[i]);
  return out.reverse();
}

/** Longest common subsequence of a short stretch: where line `at` ends up in it, or -1. */
function common(A: string[], B: string[], a0: number, a1: number, b0: number, b1: number, at: number): number {
  const n = a1 - a0, m = b1 - b0;
  if (n * m > 4_000_000) return -1;
  const w = m + 1, t = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) t[i * w + j] = A[a0 + i] === B[b0 + j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
  for (let i = 0, j = 0; i < n && j < m;) {
    if (A[a0 + i] === B[b0 + j]) { if (a0 + i === at) return b0 + j; i++; j++; }
    else if (t[(i + 1) * w + j] >= t[i * w + j + 1]) { if (a0 + i === at) return -1; i++; } else j++;
  }
  return -1;
}

/** The line in the older text that a rewrite of line `at` most likely came from, or -1. */
export function rewrittenFrom(a: string[], b: string[], at: number): number {
  const f = follow(a, b, at);
  if ("at" in f) return f.at;
  const words = (s: string) => new Set(s.toLowerCase().match(/[a-z0-9_$]+/g) || []);
  const mine = words(a[at]);
  let best = -1, score = 0.45;
  for (let i = f.gap.to[0]; i < f.gap.to[1]; i++) {
    const other = words(b[i]);
    if (!mine.size || !other.size) continue;
    let same = 0;
    for (const x of mine) if (other.has(x)) same++;
    const s = (2 * same) / (mine.size + other.size);
    if (s > score) { score = s; best = i; }
  }
  return best;
}

/** The commit that put a line in its file. `line` counts from 1. */
export async function blame<V extends Version>(h: History<V>, path: string, ref: string, line: number, step?: (versions: number) => void): Promise<Blamed<V> | null> {
  const head = await h.text(path, ref);
  if (head === null) return null;
  let lines = split(head), at = line - 1;
  if (at < 0 || at >= lines.length) return null;
  const words = lines[at];

  let newest: V | undefined;
  for (let renames = 0, again = 0; ; ) {
    // Pages are read only when a version on them is needed. `end` is where the list turned out to stop.
    const pages = new Map<number, Promise<V[]>>(), texts = new Map<string, Promise<string[] | null>>();
    let end = Infinity, seen = 0;
    const version = async (i: number): Promise<V | undefined> => {
      const n = Math.floor(i / PAGE);
      if (i >= end) return undefined;
      let p = pages.get(n);
      if (!p) {
        p = h.commits(path, ref, n + 1).then((list) => {
          if (list.length < PAGE) end = Math.min(end, n * PAGE + list.length);
          if (list.length) { seen = Math.max(seen, n * PAGE + list.length); step?.(seen); }
          return list;
        });
        pages.set(n, p);
      }
      return (await p)[i % PAGE];
    };
    const read = (sha: string) => {
      let t = texts.get(sha);
      if (!t) { t = h.text(path, sha).then((x) => (x === null ? null : split(x))); texts.set(sha, t); }
      return t;
    };
    const top = await version(0);
    if (!top) return newest ? { commit: newest, newest, path, line: at + 1, text: words } : null;
    newest ||= top;

    let have = 0;              // the oldest version known to have the line
    let commit: V | null = null, restart = false;
    /** Look at several versions at once, nearest first. Moves `have` to the last one with the line and returns the first without it. */
    const probe = async (ids: number[]): Promise<number> => {
      const got = await Promise.all(ids.map(async (i) => { const v = await version(i); return v ? read(v.sha) : null; }));
      let gone = -1, last = -1, where = -1;
      for (let k = 0; k < ids.length; k++) {
        const f = got[k] ? follow(lines, got[k]!, at) : null;
        if (f && "at" in f) { last = k; where = f.at; } else { gone = ids[k]; break; }
      }
      if (last >= 0) { have = ids[last]; at = where; lines = got[last]!; }
      return gone;
    };

    for (let turns = 0; turns < 40 && !commit && !restart; turns++) {
      // Go back in growing steps until the line is missing, then close in on the version where it appeared.
      let missing = -1;
      for (let stride = 1; missing < 0;) {
        const from = have, room = (Math.floor(from / PAGE) + 1) * PAGE - 1;
        if (from < room) {
          const ids: number[] = [];
          for (let d = stride; from + d < room; d *= 2) ids.push(from + d);
          missing = await probe([...ids.slice(0, 7), room]);
        } else { missing = await probe([from + Math.ceil(from / 2), from + from + 1]); stride = PAGE; }
      }
      while (missing - have > 1) {
        const width = missing - have, from = have;
        const gone = await probe([...new Set([1, 2, 3].map((q) => from + Math.max(1, Math.floor((width * q) / 4))))].filter((i) => i < missing));
        if (gone >= 0) missing = gone;
      }
      // The list runs through side branches too, so the version before it in the list may not be its parent.
      const c = (await version(have))!;
      let parent: string[] | null = null, there = -1, from = "";
      for (const p of c.parents) {
        const t = await read(p);
        const f = t ? follow(lines, t, at) : null;
        if (f && "at" in f) { parent = t; there = f.at; from = p; break; }
      }
      if (!parent) { commit = c; break; }
      // It was there already. Find the next version down the list that has it, or list again from that parent.
      let found = -1;
      for (let i = have + 1; found < 0 && i <= have + 16; i += 8) {
        const ids = Array.from({ length: 8 }, (_, k) => i + k);
        const got = await Promise.all(ids.map(async (k) => { const v = await version(k); return v ? read(v.sha) : null; }));
        for (let k = 0; k < got.length && found < 0; k++) {
          const f = got[k] ? follow(parent, got[k]!, there) : null;
          if (f && "at" in f) { found = ids[k]; at = f.at; lines = got[k]!; }
        }
      }
      if (found >= 0) have = found;
      else if (again++ < 12) { ref = from; lines = parent; at = there; restart = true; }
      else commit = c;
    }
    if (restart) continue;
    if (!commit) commit = (await version(have))!;

    // The file may have had another name before this commit.
    if (renames < 4 && commit.parents.length && !(await read(commit.parents[0]))) {
      const old = await h.renamedFrom(commit.sha, path);
      const before = old ? await h.text(old, commit.parents[0]) : null;
      if (old && before !== null) {
        const was = split(before), f = follow(lines, was, at);
        if ("at" in f) { path = old; ref = commit.parents[0]; lines = was; at = f.at; renames++; continue; }
      }
    }
    return { commit, newest, path, line: at + 1, text: words };
  }
}
