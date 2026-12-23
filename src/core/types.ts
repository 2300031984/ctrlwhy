// The shapes Ctrl+Why keeps. Every reason is an exact quote with a link back to where it was said.

export type SourceType = "commit" | "pr" | "review" | "comment" | "issue" | "agent" | "user" | "session";

export interface Quote {
  text: string;          // exact words, as they stand in the source
  source: SourceType;
  ref: string;           // commit sha, "pr#12", "issue#4", session id…
  author?: string;
  at?: string;
  url?: string;
}

export type DecisionKind =
  | "feature" | "fix" | "refactor" | "revert" | "dependency" | "removal" | "performance"
  | "security" | "config" | "build" | "test" | "docs" | "change";

export interface Decision {
  id: string;            // "c:<sha12>" for a commit, "pr:<n>" for a pull request, "a:<id>" when an agent recorded it
  title: string;
  kind: DecisionKind;
  why: Quote[];
  rejected: Quote[];     // alternatives turned down, and why
  constraints: Quote[];  // "don't…", "must…", "always…": what this decision asks of later changes
  context?: Quote[];     // the author's own opening words, kept when no sentence states a reason
  stance?: "provisional" | "experimental" | "reluctant";
  stanceQuote?: Quote;
  decidedBy: { name: string; how: "author" | "merger" | "approver" | "agent" | "user" };
  approvedBy?: string[];
  at: string;
  commits: string[];
  pr?: number;
  issues?: number[];
  files: string[];
  reverts?: string;      // sha this decision reverted
  revertedBy?: string;   // sha that reverted this decision
  url?: string;
  score: number;         // how much this decision explains itself, 0..1
  origin: "git" | "github" | "agent" | "user";
  summary?: string;      // agent-written plain summary (agent origin only), never presented as a quote
}

export interface Evidence {
  kind: "correction" | "command" | "revert" | "agent" | "user" | "failure";
  quote: string;
  at: string;
  session?: string;
  sha?: string;
  detail?: string;
}

export interface Rule {
  id: string;
  text: string;
  why?: string;
  paths: string[];       // globs this rule applies to; empty means the whole repository
  topics: string[];
  status: "proposed" | "accepted" | "rejected";
  origin: "learned" | "agent" | "user" | "git";
  evidence: Evidence[];
  createdAt: string;
  decidedAt?: string;
  // What the mistake looks like, so Ctrl+Why can tell whether the rule is working.
  signature?: { command?: string; terms?: string[] };
  stats: { before: number; after: number; sessionsSince: number; lastSeen?: string };
  forbid?: string;       // optional regex: added lines matching it break the rule
}

export type SessionEventType = "start" | "prompt" | "edit" | "command" | "failure" | "stop" | "end" | "commit";

export interface SessionEvent {
  t: string;
  type: SessionEventType;
  tool?: string;
  command?: string;
  file?: string;
  error?: string;
  text?: string;         // kept only for prompts that correct the agent
  sha?: string;
}

export interface SessionSummary {
  id: string;
  agent: string;
  startedAt: string;
  endedAt?: string;
  edits: number;
  commands: number;
  failures: number;
  corrections: number;
  files: string[];
  learned: string[];     // rule ids proposed from this session
  processed?: number;    // events already read by the learner for new rules (lags behind a failure awaiting its fix)
  checked?: number;      // events already counted against accepted rules
  counted?: string[];    // accepted rules already counted for this session
}

export interface RepoState {
  version: number;
  root: string;
  repoId: string;
  head?: string;
  branch?: string;
  lastSync?: string;
  remote?: { host: string; owner: string; repo: string; webBase: string; isGitHub: boolean } | null;
  commits: number;
  decisions: number;
  github?: { lastFetch?: string; prsFetched: number; rateLimitedUntil?: string; note?: string };
}

export interface FileIndex {
  // path -> decision ids, newest first
  decisions: Record<string, string[]>;
  // path -> files that usually change with it: [path, together, ofTotal]
  coupled: Record<string, Array<[string, number, number]>>;
  // path -> [author, commits]
  experts: Record<string, Array<[string, number]>>;
  // path -> sha of revert commits that touched it
  reverts: Record<string, string[]>;
}
