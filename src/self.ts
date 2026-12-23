// How to run this same program again: as a hook command, an MCP server, or a background sync.
import { spawn } from "node:child_process";
import * as path from "node:path";

declare const __filename: string;

let override: { command: string; args: string[]; env?: Record<string, string> } | null = null;

/** The editor extension runs the CLI through its own copy and Node, and says so here. */
export function setSelf(command: string, args: string[], env?: Record<string, string>): void {
  override = { command, args, env };
}

export function isSea(): boolean {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return Boolean(require("node:sea").isSea());
  } catch { return false; }
}

export function selfCommand(): { command: string; args: string[]; env?: Record<string, string> } {
  if (override) return override;
  if (isSea()) return { command: process.execPath, args: [] };
  return { command: process.execPath, args: [path.resolve(__filename)] };
}

/** Start `ctrlwhy <args>` detached, so a hook can return at once while history is read in the background. */
export function runDetached(args: string[], cwd: string): void {
  try {
    const self = selfCommand();
    const child = spawn(self.command, [...self.args, ...args], {
      cwd, detached: true, stdio: "ignore", windowsHide: true,
      env: { ...process.env, ...(self.env || {}) },
    });
    child.unref();
  } catch { /* best effort */ }
}
