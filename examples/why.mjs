// Why is this line here?   node why.mjs src/db.ts 42
import { open } from "ctrlwhy";

const [file, line] = process.argv.slice(2);
const repo = await open(process.cwd());
const answer = await repo.why({ file, line: line ? Number(line) : undefined });

for (const { decision, subject, sha } of answer.lines) {
  if (!decision) { console.log(`${sha.slice(0, 7)} ${subject}: no reason was written down`); continue; }
  console.log(decision.title, `(decided by ${decision.decidedBy.name})`);
  for (const quote of decision.why) console.log(`  why:      "${quote.text}"`);
  for (const quote of decision.rejected) console.log(`  rejected: "${quote.text}"`);
}
