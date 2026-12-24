// Reads merge requests, discussions, approvals and closed issues from GitLab. Read-only, and the token is never
// stored: it comes from the environment or (if the user allows) git's own credential store.
import { execFile } from "node:child_process";
import type { Remote } from "./git";
import { RateLimited } from "./github";
import type { PullRequest } from "./reader";
import { envVar } from "./util";

export type GitLabTokenSource = "env" | "git-credential" | "none";

/** gitlab.com and self-hosted GitLab hosts such as gitlab.example.com. Says where to look, not who to trust. */
export function isGitLabHost(host: string): boolean {
  return host === "gitlab.com" || host.includes("gitlab");
}

/**
 * A token from the environment does not say which server it belongs to, and anyone can call a server "gitlab.something"
 * and get a repository on it cloned. So it only goes to gitlab.com, or to the host the user (or GitLab CI) named.
 */
function ownsToken(host: string): boolean {
  const named = envVar("GITLAB_HOST") || process.env.GITLAB_HOST || process.env.CI_SERVER_HOST;
  return host === (named ? named.trim().replace(/^https?:\/\//i, "").replace(/[:/].*$/, "").toLowerCase() : "gitlab.com");
}

function run(cmd: string, args: string[], input?: string): Promise<string> {
  return new Promise((resolve) => {
    const child = execFile(cmd, args, { windowsHide: true, timeout: 4000, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" } }, (err, stdout) => resolve(err ? "" : String(stdout)));
    if (input !== undefined) { child.stdin?.write(input); child.stdin?.end(); }
  });
}

export async function findGitLabToken(host: string, allowGitCredential: boolean): Promise<{ token?: string; source: GitLabTokenSource }> {
  const env = envVar("GITLAB_TOKEN") || process.env.GITLAB_TOKEN || process.env.GL_TOKEN;
  if (env && ownsToken(host)) return { token: env.trim(), source: "env" };
  if (allowGitCredential) {
    const out = await run("git", ["credential", "fill"], `protocol=https\nhost=${host}\n\n`);
    const m = out.match(/^password=(.+)$/m);
    if (m) return { token: m[1].trim(), source: "git-credential" };
  }
  return { source: "none" };
}

type User = { username?: string } | null;

export class GitLab {
  calls = 0;

  constructor(private remote: Remote, private token?: string) {}

  private get base(): string {
    return `https://${this.remote.host}/api/v4/projects/${encodeURIComponent(`${this.remote.owner}/${this.remote.repo}`)}`;
  }

  private async get<T>(path: string): Promise<T | null> {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 15_000);
    this.calls++;
    try {
      const res = await fetch(`${this.base}${path}`, {
        signal: ctl.signal,
        headers: {
          accept: "application/json",
          "user-agent": "ctrlwhy-cli",
          // Not "private-token": fetch drops authorization when a redirect leaves the host, but would pass that one on.
          ...(this.token ? { authorization: `Bearer ${this.token}` } : {}),
        },
      });
      if (res.status === 404 || res.status === 410 || res.status === 422) return null;
      if (res.status === 429) {
        const retry = Number(res.headers.get("retry-after") || 0);
        throw new RateLimited(new Date(Date.now() + (retry > 0 ? retry * 1000 : 600_000)).toISOString(), "GitLab");
      }
      if (res.status === 401 && !this.token) return null; // GitLab wants a token for discussions, even on public projects
      if (res.status === 401) throw new Error("GitLab rejected the token (401). Check CTRLWHY_GITLAB_TOKEN / GITLAB_TOKEN.");
      if (!res.ok) return null;
      return (await res.json()) as T;
    } finally {
      clearTimeout(timer);
    }
  }

  async prsForCommit(sha: string): Promise<number[]> {
    const list = await this.get<Array<{ iid: number; merged_at: string | null; state?: string }>>(`/repository/commits/${sha}/merge_requests`);
    const merged = (m: { merged_at: string | null; state?: string }) => Number(Boolean(m.merged_at) || m.state === "merged");
    return (list || []).slice().sort((a, b) => merged(b) - merged(a)).map((m) => m.iid);
  }

  async pullRequest(n: number): Promise<PullRequest | null> {
    interface Mr {
      iid: number; title: string; description: string | null; author: User; state: string; merged_by: User; merge_user?: User;
      created_at: string; merged_at: string | null; web_url: string;
    }
    interface Note {
      id: number; author: User; body: string; created_at: string; system?: boolean; type?: string;
      position?: { new_path?: string; old_path?: string } | null;
    }
    const mr = await this.get<Mr>(`/merge_requests/${n}`);
    if (!mr) return null;
    const [discussions, issues, approvals] = await Promise.all([
      this.get<Array<{ notes: Note[] }>>(`/merge_requests/${n}/discussions?per_page=100`),
      this.get<Array<{ iid: number; title: string; description: string | null; author: User; web_url: string }>>(`/merge_requests/${n}/closes_issues`),
      this.get<{ approved_by: Array<{ user: User }> }>(`/merge_requests/${n}/approvals`),
    ]);
    const merged = mr.state === "merged" || Boolean(mr.merged_at);
    const notes = (discussions || []).flatMap((d) => d.notes || []).filter((x) => !x.system && Boolean(x.body && x.body.trim()));
    return {
      number: mr.iid, title: mr.title, body: mr.description || "", user: mr.author?.username || "",
      state: merged ? "closed" : mr.state === "opened" ? "open" : "closed", merged, mergedBy: (mr.merged_by || mr.merge_user)?.username,
      createdAt: mr.created_at, mergedAt: mr.merged_at || undefined, url: mr.web_url,
      reviews: (approvals?.approved_by || []).map((a) => ({ user: a.user?.username || "", state: "APPROVED", body: "", at: "", url: mr.web_url })),
      comments: notes.map((x) => {
        const path = x.position?.new_path || x.position?.old_path;
        return {
          user: x.author?.username || "", body: x.body, at: x.created_at, url: `${mr.web_url}#note_${x.id}`,
          ...(path || x.type === "DiffNote" ? { review: true, ...(path ? { path } : {}) } : {}),
        };
      }).sort((a, b) => a.at.localeCompare(b.at)).slice(0, 200),
      issues: (issues || []).map((i) => ({ number: i.iid, title: i.title, body: i.description || "", user: i.author?.username || "", url: i.web_url })),
      fetchedAt: new Date().toISOString(),
    };
  }

  async recentMergedPrs(limit: number): Promise<number[]> {
    const out: number[] = [];
    for (let page = 1; out.length < limit && page <= 10; page++) {
      const list = await this.get<Array<{ iid: number; state: string }>>(`/merge_requests?state=merged&order_by=updated_at&sort=desc&per_page=100&page=${page}`);
      if (!list || !list.length) break;
      for (const m of list) if (m.state === "merged") out.push(m.iid);
    }
    return out.slice(0, limit);
  }
}
