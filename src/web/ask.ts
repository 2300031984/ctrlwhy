// Answers "why is this line here?" for a public GitHub link, straight from the browser. It reads GitHub's public API and
// raw files (or jsDelivr's copy of them), and nothing else: there is no server of ours in between. The reading is the same code the CLI uses.
import { parseCommit, type CommitMeta } from "../core/git";
import { isCarrier, readCommit, readPullRequest, type PullRequest } from "../core/reader";
import type { Decision } from "../core/types";
import { blame, rewrittenFrom, type Blamed, type History } from "./blame";

export interface Link { owner: string; repo: string; rest: string[]; line: number; end?: number }
export interface Answer {
  owner: string; repo: string; ref: string; path: string; line: number;
  code: Array<{ n: number; text: string }>;
  commit: { sha: string; subject: string; body: string; author: string; at: string; url: string };
  pin: string; hops: number; versions: number; was?: string;
  decision?: Pick<Decision, "title" | "why" | "rejected" | "constraints" | "context" | "approvedBy" | "pr" | "url" | "at" | "revertedBy">;
}

export class Problem extends Error { constructor(public readonly kind: "link" | "line" | "missing" | "limit" | "network", message: string) { super(message); } }

/** Reads a link to a line, from github.com or the same path on this site. */
export function parseLink(s: string): Link {
  const m = s.trim().match(/^(?:(?:https?:\/\/)?[^/\s]+)?\/([\w.-]+)\/([\w.-]+)\/(?:blob|blame)\/([^?#\s]+)(?:\?[^#\s]*)?(?:#(.*))?$/);
  if (!m) throw new Problem("link", "That isn't a link to a file on GitHub. Open a file there, click a line number and copy the address.");
  const l = (m[4] || "").match(/^L(\d+)(?:C\d+)?(?:-L?(\d+))?/);
  if (!l) throw new Problem("line", "The link has no line in it. On GitHub, click the line number first, then copy the address.");
  return { owner: m[1], repo: m[2], rest: m[3].split("/").filter(Boolean).map((x) => { try { return decodeURIComponent(x); } catch { return x; } }), line: Number(l[1]), end: l[2] ? Number(l[2]) : undefined };
}

type User = { login: string } | null;
interface ApiCommit { sha: string; html_url: string; parents: Array<{ sha: string }>; commit: { message: string; author: { name: string; email: string; date: string }; committer: { name: string; date: string } }; files?: Array<{ filename: string; previous_filename?: string }> }
interface ApiPull { number: number; title: string; body: string | null; user: User; state: string; created_at: string; merged_at: string | null; html_url: string }

export async function ask(link: Link, o: { token?: string; say?: (text: string) => void } = {}): Promise<Answer> {
  const { owner, repo } = link;
  const enc = (p: string) => p.split("/").map(encodeURIComponent).join("/");
  const fetched = async (url: string, headers: Record<string, string>) => {
    for (let tries = 0; ; tries++) {
      try { return await fetch(url, { headers }); } catch {
        if (tries >= 2) throw new Problem("network", "Couldn't reach GitHub. Check your connection and try again.");
        await new Promise((done) => setTimeout(done, 600 * (tries + 1)));
      }
    }
  };
  const api = async <T>(path: string, text = false): Promise<T | null> => {
    const r = await fetched(`https://api.github.com/repos/${enc(owner)}/${enc(repo)}${path}`, { accept: text ? "application/vnd.github.raw+json" : "application/vnd.github+json", ...(o.token ? { authorization: `Bearer ${o.token}` } : {}) });
    if (r.status === 429 || (r.status === 403 && r.headers.get("x-ratelimit-remaining") === "0")) {
      const at = Number(r.headers.get("x-ratelimit-reset") || 0) * 1000;
      const mins = Math.max(1, Math.ceil(((at || Date.now() + 3_600_000) - Date.now()) / 60_000));
      throw new Problem("limit", `GitHub lets each visitor ask it 60 things an hour, and that's used up. It opens again in ${mins} minute${mins === 1 ? "" : "s"}.`);
    }
    return r.ok ? ((text ? await r.text() : await r.json()) as T) : null;
  };
  // GitHub turns away raw files of a few very large repositories (Linux is one). jsDelivr keeps a public copy of them.
  let mirror = false;
  const raw = async (path: string, ref: string, tries = 0): Promise<string | null> => {
    const fixed = /^[0-9a-f]{40}$/.test(ref);
    const r = await fetched(mirror && fixed ? `https://cdn.jsdelivr.net/gh/${enc(owner)}/${enc(repo)}@${ref}/${enc(path)}` : `https://raw.githubusercontent.com/${enc(owner)}/${enc(repo)}/${enc(ref)}/${enc(path)}`, {});
    if (r.status !== 429) return r.ok ? r.text() : null;
    if (tries >= 3) throw new Problem("limit", "GitHub is asking to slow down. Wait a minute and try again.");
    if (!fixed) {
      const whole = await api<string>(`/contents/${enc(path)}?ref=${encodeURIComponent(ref)}`, true);
      if (whole !== null) return whole;
    }
    if (mirror || !fixed) await new Promise((done) => setTimeout(done, 1200 * 2 ** tries + Math.random() * 500));
    mirror = true;
    return raw(path, ref, tries + 1);
  };

  // A branch name can have slashes in it, so the file may start later than it looks.
  let ref = "", path = "", head: string | null = null;
  for (let i = 1; i < Math.min(link.rest.length, 5) && head === null; i++) {
    ref = link.rest.slice(0, i).join("/"); path = link.rest.slice(i).join("/");
    head = await raw(path, ref);
  }
  if (head === null) throw new Problem("missing", "GitHub didn't return that file. The repo may be private, or the file may have moved.");
  const src = head.replace(/\r\n?/g, "\n").split("\n");
  let line = link.line;
  if (line > src.length) throw new Problem("line", `That file has ${src.length} lines, and the link points at line ${line}.`);
  while (line < Math.min(link.end || line + 3, src.length) && !src[line - 1].trim()) line++;

  let versions = 0;
  const name = path.split("/").pop();
  const h: History<CommitMeta> = {
    async commits(p, r, page) {
      const list = (await api<ApiCommit[]>(`/commits?path=${encodeURIComponent(p)}&sha=${encodeURIComponent(r)}&per_page=100&page=${page}`)) || [];
      return list.map((c) => parseCommit({ sha: c.sha, parents: c.parents.map((x) => x.sha).join(" "), author: c.commit.author.name, email: c.commit.author.email, at: c.commit.author.date, committer: c.commit.committer.name, committedAt: c.commit.committer.date, message: c.commit.message, rest: "" }));
    },
    text: (p, r) => raw(p, r),
    async renamedFrom(sha, p) { return (await api<ApiCommit>(`/commits/${sha}`))?.files?.find((f) => f.filename === p)?.previous_filename || null; },
  };
  const step = (n: number) => { versions = Math.max(versions, n); o.say?.(`Going back through ${n === 1 ? "the only version" : `${n}${n % 100 ? "" : "+"} versions`} of ${name}`); };
  let first = await blame(h, path, ref, line, step);
  // An old link to a branch that was renamed still opens the file, but only the new name has the history.
  if (!first && (await raw(path, "HEAD")) === head) { ref = "HEAD"; first = await blame(h, path, ref, line, step); }
  if (!first) throw new Problem("missing", "GitHub has no history for that file.");
  // Look past commits that only reformatted or moved the line, to the one that decided it.
  let found: Blamed<CommitMeta> = first, hops = 0;
  while (hops < 3 && isCarrier(found.commit) && found.commit.parents.length) {
    const [now, before]: Array<string | null> = await Promise.all([raw(found.path, found.commit.sha), raw(found.path, found.commit.parents[0])]);
    if (now === null || before === null) break;
    const at = rewrittenFrom(now.split("\n"), before.split("\n"), found.line - 1);
    const older: Blamed<CommitMeta> | null = at < 0 ? null : await blame(h, found.path, found.commit.parents[0], at + 1, step);
    if (!older) break;
    found = older; hops++;
  }

  const c = found.commit, web = `https://github.com/${owner}/${repo}`;
  o.say?.("Reading what people wrote about it");
  const pulls = ((await api<ApiPull[]>(`/commits/${c.sha}/pulls`)) || []).sort((a, b) => Number(Boolean(b.merged_at)) - Number(Boolean(a.merged_at)));
  const p = pulls.find((x) => c.prs.includes(x.number)) || pulls[0];
  let d: Decision | null | undefined;
  if (p) {
    type Said = { user: User; state?: string; body: string | null; submitted_at?: string; created_at?: string; html_url: string; path?: string };
    const [reviews, inline, comments] = await Promise.all([api<Said[]>(`/pulls/${p.number}/reviews?per_page=100`), api<Said[]>(`/pulls/${p.number}/comments?per_page=100`), api<Said[]>(`/issues/${p.number}/comments?per_page=100`)]);
    const nums = [...new Set([...(p.body || "").matchAll(/\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s+#(\d+)/gi)].map((m) => Number(m[1])))].filter((n) => n !== p.number).slice(0, 2);
    const issues = (await Promise.all(nums.map((n) => api<{ number: number; title: string; body: string | null; user: User; html_url: string; pull_request?: unknown }>(`/issues/${n}`)))).filter((i) => i && !i.pull_request);
    const said = (list: Said[] | null, review: boolean) => (list || []).map((x) => ({ user: x.user?.login || "", body: x.body || "", at: x.created_at || "", url: x.html_url, review, path: x.path }));
    const pr: PullRequest = {
      number: p.number, title: p.title, body: p.body || "", user: p.user?.login || "", state: p.state, merged: Boolean(p.merged_at), createdAt: p.created_at, mergedAt: p.merged_at || undefined, url: p.html_url,
      reviews: (reviews || []).map((r) => ({ user: r.user?.login || "", state: r.state || "", body: r.body || "", at: r.submitted_at || "", url: r.html_url })),
      comments: [...said(inline, true), ...said(comments, false)].sort((a, b) => a.at.localeCompare(b.at)),
      issues: issues.map((i) => ({ number: i!.number, title: i!.title, body: i!.body || "", user: i!.user?.login || "", url: i!.html_url })), fetchedAt: "",
    };
    d = readPullRequest(pr, [c], web);
  } else d = readCommit(c, web);

  const from = Math.max(1, line - 4), to = Math.min(src.length, line + 4);
  return {
    owner, repo, ref, path, line, pin: first.newest.sha, hops, versions,
    code: src.slice(from - 1, to).map((text, i) => ({ n: from + i, text: text.slice(0, 400) })),
    commit: { sha: c.sha, subject: c.subject, body: c.body.slice(0, 1200), author: c.author, at: c.at, url: `${web}/commit/${c.sha}` },
    was: found.path !== path ? found.path : undefined,
    decision: d ? { title: d.title, why: d.why, rejected: d.rejected, constraints: d.constraints, context: d.context, approvedBy: d.approvedBy, pr: d.pr, url: d.url, at: d.at, revertedBy: d.revertedBy } : undefined,
  };
}
