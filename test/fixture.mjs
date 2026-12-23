// Builds a small git repository whose history holds every kind of decision Ctrl+Why reads.
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

export const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
export const CLI = path.join(ROOT, "dist", "cli.js");

export function tempDir(name) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `ctrlwhy-${name}-`));
}

export function makeRepo() {
  const dir = tempDir("repo");
  let clock = Date.parse("2025-01-01T10:00:00Z");
  const env = (author) => {
    clock += 86_400_000;
    const date = new Date(clock).toISOString();
    return { ...process.env, GIT_AUTHOR_NAME: author, GIT_AUTHOR_EMAIL: `${author.toLowerCase()}@example.com`, GIT_COMMITTER_NAME: author, GIT_COMMITTER_EMAIL: `${author.toLowerCase()}@example.com`, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
  };
  const git = (args, author = "Alice") => execFileSync("git", args, { cwd: dir, env: env(author), encoding: "utf8", windowsHide: true }).trim();
  const write = (file, text) => { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), text); };
  const commit = (message, author = "Alice") => {
    const msgFile = path.join(dir, ".git", "CTRLWHY_MSG");
    fs.writeFileSync(msgFile, message);
    git(["add", "-A"], author);
    git(["commit", "-q", "-F", msgFile], author);
    return git(["rev-parse", "HEAD"]);
  };
  git(["init", "-q", "-b", "main"]);
  git(["config", "core.autocrlf", "false"]);
  git(["remote", "add", "origin", "https://github.com/example/demo.git"]);

  write("src/db.ts", [
    "import { connect } from './driver';",
    "",
    "export const pool = createPool({ size: 20, idleTimeoutMillis: 30000 });",
    "export async function query(sql: string) {",
    "  const client = await pool.acquire();",
    "  try { return await client.run(sql); } finally { pool.release(client); }",
    "}",
    "",
  ].join("\n"));
  write("src/api.ts", "export function route() { return 'v1'; }\n");
  write("docs/api.md", "# API\n\nv1\n");
  write("README.md", `# demo ${Math.random().toString(36).slice(2)}\n`);
  const first = commit("Add database layer and API", "Alice");

  write("src/db.ts", [
    "import { connect } from './driver';",
    "",
    "const connection = connect(process.env.DATABASE_URL);",
    "export async function query(sql: string) {",
    "    return connection.run(sql);",
    "}",
    "",
  ].join("\n"));
  const single = commit([
    "Use a single connection instead of a pool",
    "",
    "The pool kept 20 connections open per worker, which exhausted the database's max_connections in production.",
    "We tried lowering the pool size, but requests then queued behind each other.",
    "Do not reintroduce the connection pool without raising max_connections first.",
  ].join("\n"), "Bob");

  // A formatting commit that touches the line, so blame has to look past it.
  write("src/db.ts", fs.readFileSync(path.join(dir, "src/db.ts"), "utf8").replace("    return connection.run(sql);", "  return connection.run(sql)"));
  const prettier = commit("Run prettier", "Carol");

  for (const v of ["v2", "v3", "v4"]) {
    write("src/api.ts", `export function route() { return '${v}'; }\n`);
    write("docs/api.md", `# API\n\n${v}\n`);
    commit(`Bump the API to ${v}`, "Alice");
  }

  write("src/auth.ts", "export function refresh(token: string) { return token + '!'; }\n");
  const squash = commit([
    "feat(auth): add token refresh (#12)",
    "",
    "## Why",
    "Tokens expired mid-session, so users were logged out while typing.",
    "",
    "## Alternatives considered",
    "We considered longer-lived tokens but rejected them for security reasons.",
  ].join("\n"), "Dana");

  write("src/cache.ts", "export const cache = new RedisCache();\n");
  const redis = commit("Add redis cache", "Alice");
  git(["rm", "-q", "src/cache.ts"]);
  const revert = commit([`Revert "Add redis cache"`, "", `This reverts commit ${redis}.`, "", "Redis added 40ms to every request because of the network hop."].join("\n"), "Bob");

  git(["checkout", "-q", "-b", "feature/env"]);
  write("src/config.ts", "export const port = Number(process.env.PORT || 3000);\n");
  commit("Read the port from the environment\n\nHard-coded ports clashed in CI, because every job ran on 3000.", "Erin");
  git(["checkout", "-q", "main"]);
  git(["merge", "--no-ff", "-q", "-m", "Merge pull request #15 from example/feature/env\n\nMove configuration to environment variables", "feature/env"], "Erin");
  const merge = git(["rev-parse", "HEAD"]);
  return { dir, git, write, commit, shas: { first, single, prettier, squash, redis, revert, merge } };
}
