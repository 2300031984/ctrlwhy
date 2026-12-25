// "Which packages did this repository remove and put back?" for a public GitHub repository, from the browser.
import { repoComebacks, type Found, type Listed } from "./comebacks";
import { github, Problem } from "./github";

export { gone } from "../core/packages";

/** owner/name, or any link to a repository. */
export function parseRepo(s: string): { owner: string; repo: string } | null {
  const m = s.trim().replace(/^git@github\.com:/i, "").replace(/^(?:https?:\/\/)?(?:www\.)?github\.com\//i, "").match(/^([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:[/?#].*)?$/);
  return m && { owner: m[1], repo: m[2] };
}

interface ApiCommit { sha: string; parents: Array<{ sha: string }>; commit: { message: string; author: { name: string } | null; committer: { date: string } | null }; files?: Array<{ filename: string; patch?: string }> }

export async function repoPackages(owner: string, repo: string, o: { token?: string; say?: (done: number, all: number) => void } = {}): Promise<Found> {
  const { api, raw } = github(owner, repo, o.token), FILE = "package.json";
  let pages: number | undefined;
  const found = await repoComebacks({
    async commits(page) {
      const got = await api<ApiCommit[]>(`/commits?path=${FILE}&per_page=100&page=${page}`, false, (n) => { pages = n; });
      if (!got && page === 1) throw new Problem("missing", "GitHub has no public repo by that name. This only works for public ones.");
      return (got || []).map((c): Listed => ({ sha: c.sha, parents: c.parents.map((p) => p.sha), at: c.commit.committer?.date || "", author: c.commit.author?.name || "", subject: c.commit.message.split("\n")[0] }));
    },
    pages: () => pages,
    text: (sha) => raw(FILE, sha),
    async joinedIn(sha) {
      const files = (await api<ApiCommit>(`/commits/${sha}`))?.files || [];
      return new Set(files.filter((f) => f.filename.endsWith("/" + FILE) && !/(?:^|\/)node_modules\//.test(f.filename)).flatMap((f) => [...(f.patch || "").matchAll(/^\+\s*"([^"]+)"\s*:\s*"[^"]*"/gm)].map((m) => m[1])));
    },
    // A date without a time would mean that day at the time it is now.
    mainAt: (second) => raw(FILE, `HEAD@{${second}}`),
  }, o);
  if (!found) throw new Problem("missing", "There is no package.json at the top of that repo, and there never was one.");
  return found;
}
