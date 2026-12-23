// A review comment for a pull request that undoes an earlier decision.   node review-comment.mjs origin/main
// Prints Markdown, and nothing when there is nothing to say. Exits 1 when a decision is being undone.
import { check, open } from "ctrlwhy";

const repo = await open(process.cwd());
const { findings } = await check(repo, { base: process.argv[2] || "origin/main" });
const serious = findings.filter((f) => f.level !== "info"); // "info" only reminds of an earlier decision

for (const { file, lineNo, message, decision } of serious) {
  console.log(`- **${file}${lineNo ? `:${lineNo}` : ""}** ${message}${decision?.url ? ` ([decision](${decision.url}))` : ""}`);
}
process.exitCode = serious.length ? 1 : 0;
