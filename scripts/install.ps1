# Ctrl+Why installer for Windows. Installs the ctrlwhy command with npm (needs Node.js 18 or newer).
# Same as: npm install -g https://ctrlwhy.web.app/ctrlwhy.tgz
$ErrorActionPreference = "Stop"

Write-Host ""
Write-Host "  Ctrl+Why: why is this code here?" -ForegroundColor Yellow
Write-Host ""

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
  Write-Host "  Ctrl+Why needs Node.js 18 or newer. Install it from https://nodejs.org (or: winget install OpenJS.NodeJS.LTS)," -ForegroundColor Yellow
  Write-Host "  then open a new PowerShell and run this again."
  return
}
$major = [int]((& node -p "process.versions.node.split('.')[0]").Trim())
if ($major -lt 18) {
  Write-Host "  Node.js $(& node -v) is too old; Ctrl+Why needs 18 or newer." -ForegroundColor Yellow
  return
}

& npm install -g https://ctrlwhy.web.app/ctrlwhy.tgz

Write-Host ""
Write-Host "  Installed." -ForegroundColor Green
Write-Host ""
Write-Host "  Next, in a repository:"
Write-Host "    ctrlwhy init               read the history"
Write-Host "    ctrlwhy why <file>:<line>  why is this line here?"
Write-Host "    ctrlwhy connect cursor     give your coding agent this memory (or: claude, codex, windsurf, agents)"
Write-Host ""
