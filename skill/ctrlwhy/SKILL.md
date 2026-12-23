---
name: ctrlwhy
description: Repository memory for coding. Use before changing code you did not write, when code looks odd or redundant, before deleting or "cleaning up" something, before committing, and when the user states a lasting preference ("always…", "never…", "we use X not Y"). Ctrl+Why answers why code is the way it is from git history and pull requests (exact quotes, who decided, what was rejected), lists the team's accepted rules, and checks changes against past decisions.
---

# Ctrl+Why: the memory of this repository

Ctrl+Why has read this repository's git history and pull requests. It knows **what was decided, why (in the
exact words people wrote), what was rejected, and who decided**, plus rules the team accepted from past agent
sessions. Use it so you do not undo deliberate decisions or repeat known mistakes.

## When to use it

1. **Before editing files**: get the briefing for the files you will touch.
2. **When code looks wrong, odd or unused**: ask why before changing or removing it. Odd code is often a
   deliberate fix for a real problem.
3. **Before committing**: check the change against decisions and rules.
4. **When the user states a lasting preference**: remember it, with their exact words.
5. **When asked "why did we…" or "when did we decide…"**: search the memory instead of guessing.

## How

If the `ctrlwhy` MCP tools are available (they appear as `mcp__ctrlwhy__…`), use them:

| Need | Tool | Example |
|---|---|---|
| Briefing before editing | `context` | `{"files": ["src/db/pool.ts"], "task": "add retry on connect"}` |
| Why is this line/file here | `why` | `{"file": "src/db/pool.ts", "line": 42}` or `{"commit": "a1b2c3d"}` |
| What did we decide about X | `search` | `{"query": "why we dropped redis"}` |
| Decisions on a file/folder | `history` | `{"path": "src/auth"}` |
| Check before committing | `check` | `{}` (checks `git diff HEAD`) |
| Save a lasting rule | `remember` | `{"rule": "Use pnpm, not npm", "user_said": "always use pnpm here"}` |
| Read one commit closely | `explain_commit` then `record_decision` | quotes must be exact |

If the tools are not available, run the CLI in the terminal instead (same answers):

```bash
ctrlwhy context src/db/pool.ts --task "add retry on connect"
ctrlwhy why src/db/pool.ts:42
ctrlwhy search "why we dropped redis"
ctrlwhy history src/auth
ctrlwhy check
ctrlwhy rules add "Use pnpm, not npm" --said "always use pnpm here"
```

(If `ctrlwhy` is not installed: `npm install -g https://ctrlwhy.web.app/ctrlwhy.tgz`.)

## How to use the answers

- Quotes are the exact words of the people who made the decision. Cite them; never present them as your own
  reasoning, and never invent a reason that is not quoted.
- If a decision says **"Asks of later changes"**, follow it, or tell the user before going against it.
- If `check` reports that a change **brings back code a decision removed**, stop and tell the user why it was
  removed before continuing.
- If an edit is **stopped by Ctrl+Why**, tell the user what the decision says and ask how to go ahead. Do not work
  around it with another tool or a different spelling of the same code. If they confirm, make the same edit
  again: Ctrl+Why stops it only once per session.
- **Team rules** were accepted by the developer. Follow them. If one seems wrong for the task, ask.
- "No reason was written down" means nobody recorded one: say so rather than guessing.

## Remembering

Call `remember` (or `ctrlwhy rules add`) when the user says something that should hold beyond this task, such as
"always run the integration tests", "never edit generated files in src/gen", or "we use zod, not yup". Pass their
exact words as `user_said` (`--said` in the CLI) so the rule is accepted at once. Rules you infer yourself are only
proposed: the user accepts them later.

Do not remember one-off task details ("make the button blue").
