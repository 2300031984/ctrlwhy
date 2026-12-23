#!/bin/sh
# Ctrl+Why installer for macOS and Linux. Installs the ctrlwhy command with npm (Node.js 18 or newer).
# Same as: npm install -g https://ctrlwhy.web.app/ctrlwhy.tgz
set -e
echo ""
echo "  Ctrl+Why: why is this code here?"
echo ""
if ! command -v node >/dev/null 2>&1; then
  echo "  Ctrl+Why needs Node.js 18 or newer. Install it from https://nodejs.org, then run this again." >&2
  exit 1
fi
major=$(node -p "process.versions.node.split('.')[0]")
if [ "$major" -lt 18 ]; then
  echo "  Node.js $(node -v) is too old; Ctrl+Why needs 18 or newer." >&2
  exit 1
fi
npm install -g https://ctrlwhy.web.app/ctrlwhy.tgz
echo ""
echo "  Installed. Next, in a repository:"
echo "    ctrlwhy init               read the history"
echo "    ctrlwhy why <file>:<line>  why is this line here?"
echo "    ctrlwhy connect cursor     give your coding agent this memory (or: claude, codex, windsurf, agents)"
echo ""
