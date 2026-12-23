// Creates "shop-api", the demo repository used in the product video and in manual testing: a small Node service whose
// history holds the kind of decisions real teams make (and explain) in commits and pull requests.
// usage: node demo/make-demo-repo.mjs <target-dir>
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

const dir = path.resolve(process.argv[2] || "shop-api");
if (fs.existsSync(dir) && fs.readdirSync(dir).length) { console.error(`${dir} is not empty`); process.exit(1); }
fs.mkdirSync(dir, { recursive: true });

// History over the last five months, a few days apart.
let clock = Date.now() - 150 * 86_400_000;
const people = {
  Priya: "priya@shop.example", Bob: "bob@shop.example", Dana: "dana@shop.example", Marco: "marco@shop.example",
  Erin: "erin@shop.example", "prettier-bot": "bot@shop.example",
};
function env(who, days = 5) {
  clock += days * 86_400_000 + Math.floor(Math.random() * 6 * 3_600_000);
  const d = new Date(clock).toISOString();
  return { ...process.env, GIT_AUTHOR_NAME: who, GIT_AUTHOR_EMAIL: people[who], GIT_COMMITTER_NAME: who, GIT_COMMITTER_EMAIL: people[who], GIT_AUTHOR_DATE: d, GIT_COMMITTER_DATE: d };
}
const git = (args, who = "Priya", days = 0) => execFileSync("git", args, { cwd: dir, env: env(who, days), encoding: "utf8", windowsHide: true }).trim();
const write = (f, text) => { const p = path.join(dir, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text.replace(/^\n/, "")); };
const remove = (f) => fs.rmSync(path.join(dir, f), { force: true });
function commit(who, message, days = 5) {
  const msg = path.join(dir, ".git", "DEMO_MSG");
  fs.writeFileSync(msg, message.replace(/^\n/, ""));
  git(["add", "-A"], who);
  git(["commit", "-q", "-F", msg], who, days);
  return git(["rev-parse", "HEAD"]);
}

git(["init", "-q", "-b", "main"]);
git(["config", "core.autocrlf", "false"]);

// ---------------------------------------------------------------------------------------------------------------
write("package.json", `
{
  "name": "shop-api",
  "version": "1.0.0",
  "private": true,
  "scripts": {
    "start": "node dist/index.js",
    "build": "tsc -p .",
    "test:unit": "node --test"
  },
  "dependencies": {
    "express": "^4.21.0",
    "pg": "^8.13.0"
  },
  "devDependencies": {
    "typescript": "^5.6.0"
  }
}
`);
write("tsconfig.json", `
{
  "compilerOptions": { "target": "ES2022", "module": "commonjs", "outDir": "dist", "strict": true, "esModuleInterop": true },
  "include": ["src"]
}
`);
write("src/config.ts", `
export const config = {
  databaseUrl: process.env.DATABASE_URL || "postgres://localhost:5432/shop",
  port: Number(process.env.PORT || 3000),
}
`);
write("src/db.ts", `
import { Pool } from "pg"
import { config } from "./config"

export const pool = new Pool({ connectionString: config.databaseUrl, max: 20 })

export async function query<T>(sql: string, params: unknown[] = []): Promise<T[]> {
  const result = await pool.query(sql, params)
  return result.rows as T[]
}
`);
write("src/routes/orders.ts", `
import { Router } from "express"
import { query } from "../db"

export const orders = Router()

orders.get("/orders/:id", async (req, res) => {
  const [order] = await query("select * from orders where id = $1", [req.params.id])
  if (!order) return res.status(404).json({ error: "not found" })
  res.json(order)
})
`);
write("src/index.ts", `
import express from "express"
import { config } from "./config"
import { orders } from "./routes/orders"

const app = express()
app.use(express.json())
app.use(orders)
app.listen(config.port, () => console.log(\`shop-api on :\${config.port}\`))
`);
write("docs/api/orders.md", "# Orders API\n\n## GET /orders/:id\n\nReturns one order.\n");
write("README.md", "# shop-api\n\nThe orders, auth and payments service behind the shop's checkout.\n");
write("test/orders.test.js", `
const test = require("node:test")
const assert = require("node:assert")

test("an order id is a positive integer", () => {
  const valid = (id) => /^\\d+$/.test(id) && Number(id) > 0
  assert.equal(valid("42"), true)
  assert.equal(valid("-1"), false)
})
`);
commit("Priya", `
Initial service: the orders API on Postgres

Express and pg. The orders endpoint is the first thing the checkout team needs.
`, 0);

// ---------------------------------------------------------------------------------------------------------------
write("src/cache.ts", `
import { createClient } from "redis"

export const cache = createClient({ url: process.env.REDIS_URL })
`);
write("src/routes/orders.ts", fs.readFileSync(path.join(dir, "src/routes/orders.ts"), "utf8")
  .replace('import { query } from "../db"', 'import { query } from "../db"\nimport { cache } from "../cache"')
  .replace('  const [order] = await query', '  const hit = await cache.get(`order:${req.params.id}`)\n  if (hit) return res.json(JSON.parse(hit))\n  const [order] = await query'));
const redis = commit("Bob", `
Add a Redis cache in front of order lookups

Order lookups are the hottest read path, about 60% of all requests.
`);

// ---------------------------------------------------------------------------------------------------------------
write("src/auth/tokens.ts", `
// Access tokens are refreshed shortly before they expire.
export const ACCESS_TOKEN_SECONDS = 15 * 60
export const REFRESH_MARGIN_SECONDS = 120

export function needsRefresh(expiresAt: number, now = Date.now() / 1000): boolean {
  return expiresAt - now < REFRESH_MARGIN_SECONDS
}
`);
commit("Dana", `
feat(auth): refresh access tokens before they expire (#42)

## Why
Access tokens expired in the middle of checkout, so customers were sent back to the login page with a full cart. Support logged 38 tickets about it in one week.

## Alternatives considered
We considered longer-lived tokens, but rejected them because a stolen token would then stay valid for a whole day.

## Notes
Do not lower REFRESH_MARGIN_SECONDS below 60: mobile clients on slow networks need the head start.
`);

// ---------------------------------------------------------------------------------------------------------------
remove("src/cache.ts");
write("src/routes/orders.ts", fs.readFileSync(path.join(dir, "src/routes/orders.ts"), "utf8")
  .replace('\nimport { cache } from "../cache"', "")
  .replace('  const hit = await cache.get(`order:${req.params.id}`)\n  if (hit) return res.json(JSON.parse(hit))\n', ""));
commit("Bob", `
Revert "Add a Redis cache in front of order lookups"

This reverts commit ${redis}.

The cache added 40 ms to every request because of the network hop to Redis, and invalidation bugs showed stale order statuses after refunds. An in-process LRU is enough at our size.
`);

// ---------------------------------------------------------------------------------------------------------------
write("src/db.ts", `
import { Client } from "pg"
import { config } from "./config"

const client = new Client({ connectionString: config.databaseUrl })
let connected: Promise<void> | null = null

export async function query<T>(sql: string, params: unknown[] = []): Promise<T[]> {
  connected ??= client.connect()
  await connected
  const result = await client.query(sql, params)
  return result.rows as T[]
}
`);
commit("Marco", `
Use a single database connection per worker instead of a pool

The pool kept 20 connections open per worker. With 12 workers that is 240 connections, which exhausted Postgres's max_connections of 200 during the Black Friday load test.
We tried lowering the pool size to 5, but requests then queued behind each other and p95 latency doubled.
Do not reintroduce the connection pool without raising max_connections and putting PgBouncer in front first.
`);

// ---------------------------------------------------------------------------------------------------------------
for (const f of ["src/db.ts", "src/config.ts", "src/routes/orders.ts", "src/index.ts"]) {
  const p = path.join(dir, f);
  // Statements end in ";"; a block's closing brace does not.
  fs.writeFileSync(p, fs.readFileSync(p, "utf8").split("\n").map((l) => (/[)\]}"'`\w]$/.test(l) && !/^\s*\/\//.test(l) && !/[{(,]$/.test(l) && l.trim() !== "}" ? l + ";" : l)).join("\n"));
}
write(".prettierrc", '{ "semi": true }\n');
commit("prettier-bot", "Run prettier on src/", 2);

// ---------------------------------------------------------------------------------------------------------------
write("src/payments/webhooks.ts", `
import { query } from "../db";

const MAX_ATTEMPTS = 8;

// Retries with exponential backoff: 1 s, 2 s, 4 s ... up to about four minutes.
export async function handleEvent(event: { id: string; type: string; data: unknown }, attempt = 1): Promise<void> {
  try {
    await query("insert into payment_events (id, type, data) values ($1, $2, $3) on conflict (id) do nothing", [event.id, event.type, event.data]);
  } catch (err) {
    if (attempt >= MAX_ATTEMPTS) throw err;
    await new Promise((r) => setTimeout(r, 1000 * 2 ** (attempt - 1)));
    return handleEvent(event, attempt + 1);
  }
}
`);
commit("Erin", `
Retry payment webhooks with exponential backoff

Stripe stops retrying a webhook after three days, and our handler failed whenever the database restarted, so some payments were never marked as paid.
Always use the Stripe event id as the idempotency key: Stripe can deliver the same event twice.
`);

// ---------------------------------------------------------------------------------------------------------------
const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
pkg.dependencies["node-fetch"] = "2.7.0";
write("package.json", JSON.stringify(pkg, null, 2) + "\n");
commit("Priya", `
Pin node-fetch to 2.x

node-fetch 3 is ESM-only, which breaks our CommonJS build.
Don't upgrade it until the service moves to ESM.
`);

// ---------------------------------------------------------------------------------------------------------------
const orderSteps = [
  ["Marco", "Filter orders by status", "status", "GET /orders?status=paid returns only orders with that status."],
  ["Priya", "Return order totals in minor units", "totals", "Totals are integers in minor units (cents), so no rounding errors."],
  ["Marco", "Paginate GET /orders", "pagination", "GET /orders takes ?cursor= and returns at most 50 orders."],
];
for (const [who, title, key, doc] of orderSteps) {
  fs.appendFileSync(path.join(dir, "src/routes/orders.ts"), `\n// ${title.toLowerCase()}\norders.get("/orders", async (_req, res) => res.json([])); // ${key}\n`);
  fs.appendFileSync(path.join(dir, "docs/api/orders.md"), `\n## ${title}\n\n${doc}\n`);
  commit(who, title, 3);
}

// ---------------------------------------------------------------------------------------------------------------
git(["checkout", "-q", "-b", "rate-limit-login"]);
write("src/middleware/rateLimit.ts", `
const attempts = new Map<string, { count: number; until: number }>();

// At most 5 failed logins per IP and email in 15 minutes.
export function allowLogin(ip: string, email: string, now = Date.now()): boolean {
  const key = \`\${ip}|\${email.toLowerCase()}\`;
  const a = attempts.get(key);
  if (a && a.until > now && a.count >= 5) return false;
  return true;
}
`);
commit("Erin", `
Rate-limit login attempts by IP and email

We saw a credential-stuffing attack on 2 October: 40,000 login attempts from 300 IP addresses in one hour.
We considered a CAPTCHA, but rejected it because it cut checkout conversion by 4% in the A/B test.
`, 2);
write("src/routes/auth.ts", `
import { Router } from "express";
import { allowLogin } from "../middleware/rateLimit";

export const auth = Router();

auth.post("/login", (req, res) => {
  if (!allowLogin(req.ip || "", String(req.body.email || ""))) return res.status(429).json({ error: "too many attempts" });
  res.json({ ok: true });
});
`);
commit("Erin", "Wire the login rate limit into POST /login", 1);
git(["checkout", "-q", "main"]);
git(["merge", "--no-ff", "-q", "-m", "Merge pull request #57 from shop/rate-limit-login\n\nRate-limit login attempts", "rate-limit-login"], "Priya", 1);
git(["branch", "-q", "-d", "rate-limit-login"]);

// ---------------------------------------------------------------------------------------------------------------
write("README.md", "# shop-api\n\nThe orders, auth and payments service behind the shop's checkout.\n\nRun the tests with `npm run test:unit`.\n");
commit("Dana", "Update README", 4);

fs.rmSync(path.join(dir, ".git", "DEMO_MSG"), { force: true });
console.log(`Created ${dir} with ${git(["rev-list", "--count", "HEAD"])} commits`);
