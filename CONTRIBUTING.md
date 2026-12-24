# Contributing

Thanks for helping. Small pull requests are easiest to review.

## The most useful report

A line in a public repo where Ctrl+Why missed the reason, or showed the wrong one. Open an issue with the repo, the
file and line, and the sentence it should have found. That usually turns into a test and a fix.

## Setup

```bash
git clone https://github.com/DhanushKenkiri/ctrlwhy
cd ctrlwhy
npm install
npm run build
npm test                      # builds small git repos in a temp folder; your own ~/.ctrlwhy is not touched
node dist/cli.js why README.md:1
```

To try the extension, run `npm run build` and then `code --extensionDevelopmentPath="$PWD/vscode" <some repo>`.
`npm run test:vscode` runs the tests inside a separate VS Code.

`node demo/make-demo-repo.mjs /tmp/shop-api` makes a repo with a good history to play with.

## Where things are

| | |
|---|---|
| `src/core/reader.ts` | Finds the sentences that give a reason. Most accuracy fixes go here. |
| `src/core/git.ts`, `github.ts`, `gitlab.ts` | Read the history |
| `src/core/memory.ts` | Answers why, context, search and history |
| `src/core/guard.ts` | `check` |
| `src/core/tools.ts`, `src/mcp/server.ts` | What agents can ask |
| `src/cli.ts`, `src/ui`, `src/vscode` | Command line, browser app, extension |
| `src/lib.ts` | The Node API |

## Three rules

1. **Quotes are exact.** Never rewrite, shorten or generate a reason. If none was written, say so.
2. **No runtime dependencies**, and nothing leaves the machine except reads from GitHub and GitLab.
3. **A fix comes with a test** that fails without it.
