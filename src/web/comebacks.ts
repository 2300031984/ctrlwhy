// The packages a repository removed and later put back, found without git: from GitHub's list of the commits that touched
// package.json and the file's text at those commits. The rules are the command line's own (src/core/packages.ts).
import { packagesIn, storiesOf, type Comeback, type Version } from "../core/packages";

export interface Listed { sha: string; parents: string[]; at: string; author: string; subject: string }
export interface Source {
  /** Commits that touched the file, newest first. A page with fewer than 100 is the last one. */
  commits(page: number): Promise<Listed[]>;
  /** How many pages of commits there are, once the first one was read. */
  pages?(): number | undefined;
  /** The file's text at a commit, or null when it was not there. */
  text(sha: string): Promise<string | null>;
  /** The packages a commit added to the other package.json files of the same repository. */
  joinedIn?(sha: string): Promise<Set<string>>;
  /** The file's text on the main branch at a moment, in seconds since 1970. */
  mainAt?(second: number): Promise<string | null>;
}
/** `since` is set when the history was too long to read whole: the date of the oldest change that was read. */
export interface Found { list: Comeback[]; changes: number; since?: string; packages: number }

const PAGE = 100;
const PAGES = 10;
const ASK = 14;
/** A commit whose title says it only changes version numbers. It is read all the same when its neighbours disagree. */
const VERSIONS_ONLY = /^(?:v?\d+\.\d+(?:\.\d+)?\S*$|(?:(?:chore|build|deps|release|ci|fix)(?:\([^)]*\))?!?:\s*)?(?:bump|release|publish|version|prepare release)\b|(?:chore|build|fix)\(deps[^)]*\)|chore\(release\))/i;
const same = (a: Set<string>, b: Set<string>) => a.size === b.size && [...a].every((x) => b.has(x));

async function each<T>(list: T[], f: (x: T) => Promise<void>): Promise<void> {
  let i = 0;
  await Promise.all(Array.from({ length: 64 }, async () => { while (i < list.length) await f(list[i++]); }));
}

export async function repoComebacks(src: Source, o: { most?: number; say?: (done: number, all: number) => void } = {}): Promise<Found | null> {
  const most = o.most ?? 600;
  const listed: Listed[] = [];
  let whole = false;
  for (let page = 1, once = 1; !whole && page <= PAGES; page += once) {
    // When the number of pages is known, the ones that will be needed are asked for together, judging by the ones already read.
    const useful = listed.filter((c) => !VERSIONS_ONLY.test(c.subject)).length, end = src.pages?.();
    if (useful >= most) break;
    once = page > 1 && end ? Math.max(1, Math.min(6, Math.ceil((most - useful) / Math.max(1, useful / (page - 1))), Math.min(end, PAGES) - page + 1)) : 1;
    const got = await Promise.all(Array.from({ length: once }, (_, i) => src.commits(page + i)));
    listed.push(...got.flat());
    whole = got[once - 1].length < PAGE;
  }
  if (!listed.length) return null;

  const texts = new Map<string, Set<string> | null>();
  /** When each text was first written, as far as was read. */
  const written = new Map<string, number>(), dated = new Map(listed.map((c) => [c.sha, Date.parse(c.at)]));
  let done = 0, all = 0;
  /** The packages at each of these commits, many at once. A version that isn't valid JSON is null. */
  const read = async (shas: string[]) => {
    const todo = [...new Set(shas)].filter((s) => !texts.has(s));
    all += todo.length;
    await each(todo, async (s) => { const x = await src.text(s); texts.set(s, x === null ? null : packagesIn(x)); o.say?.(++done, all);
      const at = dated.get(s);
      if (x !== null && at !== undefined && !(written.get(x)! <= at)) written.set(x, at);
    });
  };

  // The newest `most` changes that may have touched the list of packages, and the very first one if the history is whole.
  let used = listed, n = 0;
  const cut = listed.findIndex((c) => !VERSIONS_ONLY.test(c.subject) && ++n > most);
  if (cut >= 0) { used = listed.slice(0, cut); whole = false; }
  const line = [...used].reverse();
  await read(line.filter((c, i) => i === 0 || i === line.length - 1 || !VERSIONS_ONLY.test(c.subject)).map((c) => c.sha));
  // Between two versions that differ, a commit that was passed over may be the one that made the difference.
  const between: string[] = [];
  let before: Set<string> | null = null, passed: string[] = [];
  for (const c of line) {
    const d = texts.get(c.sha);
    if (d === undefined) { passed.push(c.sha); continue; }
    if (d) { if (before && !same(before, d)) between.push(...passed); before = d; passed = []; }
  }
  await read(between);
  const mine = new Set(line.map((c) => c.sha).filter((s) => texts.has(s)));

  // The list runs through side branches too, so what a commit changed is judged against its own parent.
  const changed: Listed[] = [];
  before = null;
  for (const c of line) { const d = texts.get(c.sha); if (!d) continue; if (before && !same(before, d) && c.parents.length === 1) changed.push(c); before = d; }
  await read(changed.map((c) => c.parents[0]));
  const ours = new Set(changed.map((c) => c.sha));
  const versions: Version[] = [];
  let state: Set<string> | null = null;
  for (const c of line) {
    const d = mine.has(c.sha) ? texts.get(c.sha) : null;
    if (!d) continue;
    if (!state) state = d;
    else if (ours.has(c.sha)) {
      const was = texts.get(c.parents[0]);
      const next: Set<string> = new Set(was ? state : d);
      if (was) { for (const x of d) if (!was.has(x)) next.add(x); for (const x of was) if (!d.has(x)) next.delete(x); }
      state = next;
    }
    versions.push({ sha: c.sha, at: c.at, author: c.author, subject: c.subject, deps: state });
  }
  if (!versions.length) return null;

  let list = storiesOf("package.json", versions, () => false);
  const names = new Set(list.map((c) => c.name));
  // What the main branch had one second before a step. GitHub sometimes answers with a later file (for any moment between 9 June
  // and 21 July 2025 it gives today's), so a text that was written after the step says nothing.
  const before1 = (s: { at: string }) => Math.floor(Date.parse(s.at) / 1000) - 1, main = new Map<number, Set<string> | null>();
  const readMain = async () => each([...new Set(list.flatMap((c) => c.steps.map(before1)))].filter((t) => !main.has(t)), async (t) => { const x = await src.mainAt!(t); main.set(t, x === null || written.get(x)! > t * 1000 ? null : packagesIn(x)); });
  const onMain = src.mainAt && readMain();
  onMain?.catch(() => {});
  if (src.joinedIn && list.length) {
    // Moving to another package.json of the same repository is not leaving. Asking costs a request, so only where it matters.
    const left = list.flatMap((c) => c.steps.filter((s) => s.what === "removed")).sort((x, y) => (x.at < y.at ? 1 : -1));
    const joined = new Map<string, Set<string>>();
    await Promise.all([...new Set(left.map((s) => s.sha))].slice(0, ASK).map(async (s) => { joined.set(s, await src.joinedIn!(s)); }));
    list = storiesOf("package.json", versions, (sha, name) => joined.get(sha)?.has(name) || false).filter((c) => names.has(c.name));
  }
  if (onMain) {
    // The list has every branch in it. What counts is what the main branch had just before each step.
    await onMain;
    await readMain();
    const had = (s: { at: string }, name: string) => main.get(before1(s))?.has(name);
    for (const c of list) {
      const kept: typeof c.steps = [];
      for (let i = 0; i < c.steps.length; i++) {
        const s = c.steps[i], last = kept[kept.length - 1];
        if (s.what === "removed" ? had(s, c.name) !== false && last?.what !== "removed" : had(s, c.name) !== true && last?.what === "removed") kept.push(s);
      }
      c.steps = kept;
    }
    list = list.filter((c) => c.steps.some((s) => s.what === "back"));
  }
  const now = texts.get(line[line.length - 1].sha) || versions[versions.length - 1].deps;
  for (const c of list) c.here = now.has(c.name);
  const when = (c: Comeback) => Date.parse(c.steps[c.steps.length - 1].at);
  return { list: list.sort((a, b) => when(b) - when(a)), changes: used.length, since: whole ? undefined : line[0].at, packages: now.size };
}
