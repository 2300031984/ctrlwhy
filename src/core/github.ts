// Reads pull requests, reviews, comments and linked issues from GitHub. Read-only, and the token is never stored:
// it comes from the environment, the GitHub CLI, the editor's GitHub sign-in, or (if the user allows) git's own
// credential store.
import { execFile } from "node:child_process";
import type { PullRequest } from "./reader";
import type { Remote } from "./git";
import { envVar } from "./util";

export type TokenSource = "env" | "gh" | "editor" | "git-credential" | "none";

let editorToken: string | undefined;
/** The VS Code extension passes the user's GitHub sign-in here; it lives only in memory. */
export function setEditorToken(token: string | undefined): void { editorToken = token; }

function run(cmd: string, args: string[], input?: string): Promise<string> {
  return new Promise((resolve) => {
    const child = execFile(cmd, args, { windowsHide: true, timeout: 4000, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" } }, (err, stdout) => resolve(err ? "" : String(stdout)));
    if (input !== undefined) { child.stdin?.write(input); child.stdin?.end(); }
  });
}

export async function findToken(host: string, allowGitCredential: boolean): Promise<{ token?: string; source: TokenSource }> {
  const env = envVar("GITHUB_TOKEN") || process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  if (env) return { token: env.trim(), source: "env" };
  if (editorToken) return { token: editorToken, source: "editor" };
  const gh = (await run("gh", ["auth", "token", "--hostname", host])).trim();
  if (gh) return { token: gh, source: "gh" };
  if (allowGitCredential) {
    const out = await run("git", ["credential", "fill"], `protocol=https\nhost=${host}\n\n`);
    const m = out.match(/^password=(.+)$/m);
    if (m) return { token: m[1].trim(), source: "git-credential" };
  }
  return { source: "none" };
}

export class RateLimited extends Error {
  constructor(public readonly until: string, service = "GitHub") { super(`${service} rate limit reached; resets at ${until}`); }
}

export class GitHub {
  private api: string;
  calls = 0;

  constructor(private remote: Remote, private token?: string) {
    // Only GitHub's own API host, or the API of the GitHub Enterprise host this repository lives on.
    this.api = remote.host === "github.com" ? "https://api.github.com" : `https://${remote.host}/api/v3`;
  }

  private async get<T>(path: string): Promise<T | null> {
    const url = `${this.api}${path}`;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 15_000);
    this.calls++;
    try {
      const res = await fetch(url, {
        signal: ctl.signal,
        headers: {
          accept: "application/vnd.github+json",
          "x-github-api-version": "2022-11-28",
          "user-agent": "ctrlwhy-cli",
          ...(this.token ? { authorization: `Bearer ${this.token}` } : {}),
        },
      });
      if (res.status === 404 || res.status === 410 || res.status === 422) return null;
      if (res.status === 403 || res.status === 429) {
        const reset = Number(res.headers.get("x-ratelimit-reset") || 0);
        if (res.headers.get("x-ratelimit-remaining") === "0" || res.status === 429) {
          throw new RateLimited(new Date((reset || Date.now() / 1000 + 600) * 1000).toISOString());
        }
        return null;
      }
      if (res.status === 401) throw new Error("GitHub rejected the token (401). Check CTRLWHY_GITHUB_TOKEN / gh auth.");
      if (!res.ok) return null;
      return (await res.json()) as T;
    } finally {
      clearTimeout(timer);
    }
  }

  private base(): string { return `/repos/${this.remote.owner}/${this.remote.repo}`; }

  async prsForCommit(sha: string): Promise<number[]> {
    const list = await this.get<Array<{ number: number; merged_at: string | null }>>(`${this.base()}/commits/${sha}/pulls`);
    return (list || []).sort((a, b) => Number(Boolean(b.merged_at)) - Number(Boolean(a.merged_at))).map((p) => p.number);
  }

  async pullRequest(n: number): Promise<PullRequest | null> {
    type U = { login: string } | null;
    const pr = await this.get<{ number: number; title: string; body: string | null; user: U; state: string; merged: boolean; merged_by: U; created_at: string; merged_at: string | null; html_url: string }>(`${this.base()}/pulls/${n}`);
    if (!pr) return null;
    const [reviews, reviewComments, comments] = await Promise.all([
      this.get<Array<{ user: U; state: string; body: string | null; submitted_at: string; html_url: string }>>(`${this.base()}/pulls/${n}/reviews?per_page=100`),
      this.get<Array<{ user: U; body: string; created_at: string; html_url: string; path: string }>>(`${this.base()}/pulls/${n}/comments?per_page=100`),
      this.get<Array<{ user: U; body: string; created_at: string; html_url: string }>>(`${this.base()}/issues/${n}/comments?per_page=100`),
    ]);
    const body = pr.body || "";
    const issueNums = [...new Set([...body.matchAll(/\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s+#(\d+)/gi)].map((m) => Number(m[1])))].filter((x) => x !== n).slice(0, 3);
    const issues = [];
    for (const i of issueNums) {
      const issue = await this.get<{ number: number; title: string; body: string | null; user: U; html_url: string; pull_request?: unknown }>(`${this.base()}/issues/${i}`);
      if (issue && !issue.pull_request) issues.push({ number: issue.number, title: issue.title, body: issue.body || "", user: issue.user?.login || "", url: issue.html_url });
    }
    return {
      number: pr.number, title: pr.title, body, user: pr.user?.login || "", state: pr.state, merged: pr.merged,
      mergedBy: pr.merged_by?.login, createdAt: pr.created_at, mergedAt: pr.merged_at || undefined, url: pr.html_url,
      reviews: (reviews || []).map((r) => ({ user: r.user?.login || "", state: r.state, body: r.body || "", at: r.submitted_at, url: r.html_url })),
      comments: [
        ...(reviewComments || []).map((c) => ({ user: c.user?.login || "", body: c.body, at: c.created_at, url: c.html_url, review: true, path: c.path })),
        ...(comments || []).map((c) => ({ user: c.user?.login || "", body: c.body, at: c.created_at, url: c.html_url })),
      ].sort((a, b) => a.at.localeCompare(b.at)).slice(0, 200),
      issues,
      fetchedAt: new Date().toISOString(),
    };
  }

  async recentMergedPrs(limit: number): Promise<number[]> {
    const out: number[] = [];
    for (let page = 1; out.length < limit && page <= 10; page++) {
      const list = await this.get<Array<{ number: number; merged_at: string | null }>>(`${this.base()}/pulls?state=closed&sort=updated&direction=desc&per_page=100&page=${page}`);
      if (!list || !list.length) break;
      for (const p of list) if (p.merged_at) out.push(p.number);
    }
    return out.slice(0, limit);
  }
}
