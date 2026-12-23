// The MCP server coding agents connect to (Claude Code, Cursor, Copilot, Codex, Windsurf…). Stdio, newline-
// delimited JSON-RPC, no dependencies. It watches the repository's .git folder and re-reads history the moment a
// commit lands, so answers are always current.
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { Memory } from "../core/memory";
import { renderDecision, renderRule } from "../core/render";
import { TOOLS, callTool } from "../core/tools";
import * as G from "../core/git";
import { VERSION, envVar } from "../core/util";

const PROTOCOLS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

const INSTRUCTIONS = `Ctrl+Why is this repository's memory: the decisions behind the code, with the exact reasons people wrote in commits, pull requests and reviews, plus rules the team accepted.
- Before editing files, call context with those files (and the task) to learn the rules, decisions and constraints that apply.
- When code looks odd, redundant or wrong, call why on it before changing or removing it: it may be deliberate.
- Before committing, call check to catch changes that undo a decision or break a rule.
- When the user states a lasting preference ("always…", "never…", "we use X, not Y"), call remember with their exact words in user_said.
Quotes in answers are exact words from the source; never present them as your own reasoning.`;

// Answers that may still be thin while the history is being read say so.
const NOTED = new Set(["context", "why", "search", "history"]);

type Json = Record<string, unknown>;

export async function startMcp(opts: { repo?: string } = {}): Promise<void> {
  const log = (...a: unknown[]) => process.stderr.write(`[ctrlwhy] ${a.map(String).join(" ")}\n`);
  let mem: Memory | null = null;
  let opening: Promise<Memory | null> | null = null;
  let syncing: Promise<unknown> | null = null;
  let clientRoots = false;
  let pendingId = 1000;
  const waiters = new Map<number, (v: Json) => void>();

  const send = (msg: Json) => process.stdout.write(JSON.stringify(msg) + "\n");
  const request = (method: string, params: Json = {}): Promise<Json> => new Promise((resolve) => {
    const id = pendingId++;
    waiters.set(id, resolve);
    send({ jsonrpc: "2.0", id, method, params });
    setTimeout(() => { if (waiters.delete(id)) resolve({}); }, 5000);
  });

  async function openMemory(): Promise<Memory | null> {
    if (mem) return mem;
    if (opening) return opening;
    opening = (async () => {
      const candidates = [opts.repo, envVar("REPO"), process.cwd()].filter(Boolean) as string[];
      if (clientRoots) {
        const r = await request("roots/list");
        const roots = (r.roots as Array<{ uri: string }> | undefined) || [];
        for (const root of roots) { try { candidates.push(fileURLToPath(root.uri)); } catch { /* not a file uri */ } }
      }
      for (const c of candidates) {
        try { mem = await Memory.open(c); break; } catch { /* not a git repository */ }
      }
      if (mem) {
        log(`memory for ${mem.root}`);
        const st = mem.state();
        if (!st.lastSync) syncing = mem.sync({ onProgress: (m) => log(m) }).catch((e) => log("sync failed:", e.message)).finally(() => { syncing = null; });
        else mem.refresh().catch(() => {});
        watch(mem);
      }
      return mem;
    })();
    return opening;
  }

  function watch(m: Memory): void {
    G.gitCommonDir(m.root).then((dir) => {
      let timer: NodeJS.Timeout | null = null;
      const kick = () => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          if (syncing) return;
          syncing = m.refresh().then((moved) => moved && log("new commits read")).catch(() => {}).finally(() => { syncing = null; });
        }, 1500);
      };
      for (const target of [path.join(dir, "HEAD"), path.join(dir, "refs", "heads"), path.join(dir, "logs", "HEAD")]) {
        try { fs.watch(target, { recursive: false }, kick).on("error", () => {}); } catch { /* not there */ }
      }
    }).catch(() => {});
  }

  async function call(name: string, a: Json): Promise<{ text: string; isError?: boolean }> {
    const m = await openMemory();
    if (!m) return { text: "This folder is not inside a git repository, so Ctrl+Why has no history to read. Open the project's folder (or pass --repo).", isError: true };
    if (syncing && !m.state().lastSync) {
      await Promise.race([syncing, new Promise((r) => setTimeout(r, 20_000))]);
    }
    const note = !m.state().lastSync ? "\n\n(Ctrl+Why is still reading this repository's history; answers will get fuller in a moment.)" : "";
    const r = await callTool(m, name, a);
    return NOTED.has(name) && !r.isError ? { text: r.text + note } : r;
  }

  async function handle(msg: Json): Promise<void> {
    const id = msg.id as number | string | undefined;
    const method = msg.method as string | undefined;
    if (!method) {
      if (typeof id === "number" && waiters.has(id)) { waiters.get(id)!((msg.result as Json) || {}); waiters.delete(id); }
      return;
    }
    const reply = (result: unknown) => id !== undefined && send({ jsonrpc: "2.0", id, result });
    const fail = (code: number, message: string) => id !== undefined && send({ jsonrpc: "2.0", id, error: { code, message } });
    const p = (msg.params as Json) || {};
    try {
      switch (method) {
        case "initialize": {
          const asked = String(p.protocolVersion || "");
          clientRoots = Boolean((p.capabilities as Json | undefined)?.roots);
          reply({ protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0], capabilities: { tools: { listChanged: false }, resources: { listChanged: false } }, serverInfo: { name: "ctrlwhy", title: "Ctrl+Why", version: VERSION }, instructions: INSTRUCTIONS });
          return;
        }
        case "notifications/initialized": openMemory().catch(() => {}); return;
        case "ping": reply({}); return;
        case "tools/list": reply({ tools: TOOLS }); return;
        case "tools/call": {
          const name = String(p.name || "");
          if (!TOOLS.some((t) => t.name === name)) { fail(-32602, `Unknown tool: ${name}`); return; }
          try {
            const r = await call(name, (p.arguments as Json) || {});
            reply({ content: [{ type: "text", text: r.text }], isError: Boolean(r.isError) });
          } catch (e) {
            reply({ content: [{ type: "text", text: `Ctrl+Why could not answer: ${(e as Error).message}` }], isError: true });
          }
          return;
        }
        case "resources/list":
          reply({ resources: [
            { uri: "ctrlwhy://rules", name: "Team rules", description: "Rules accepted for this repository", mimeType: "text/markdown" },
            { uri: "ctrlwhy://recent", name: "Recent decisions", description: "The latest decisions with their reasons", mimeType: "text/markdown" },
          ] });
          return;
        case "resources/read": {
          const m = await openMemory();
          const uri = String(p.uri || "");
          let text = "Not inside a git repository.";
          if (m && uri === "ctrlwhy://rules") text = m.store.rules().filter((r) => r.status === "accepted").map((r) => renderRule(r)).join("\n") || "No accepted rules yet.";
          else if (m && uri === "ctrlwhy://recent") text = m.recent(12).map((d) => renderDecision(d, { compact: true })).join("\n\n") || "No decisions recorded yet.";
          else if (m) { fail(-32002, `Unknown resource ${uri}`); return; }
          reply({ contents: [{ uri, mimeType: "text/markdown", text }] });
          return;
        }
        case "resources/templates/list": reply({ resourceTemplates: [] }); return;
        case "prompts/list": reply({ prompts: [] }); return;
        case "logging/setLevel": reply({}); return;
        default:
          if (method.startsWith("notifications/")) return;
          fail(-32601, `Method not found: ${method}`);
      }
    } catch (e) {
      fail(-32603, (e as Error).message);
    }
  }

  let buffer = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk: string) => {
    buffer += chunk;
    let nl: number;
    while ((nl = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line) continue;
      let msg: Json;
      try { msg = JSON.parse(line); } catch { send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }); continue; }
      if (Array.isArray(msg)) (msg as Json[]).forEach((x) => void handle(x));
      else void handle(msg);
    }
  });
  process.stdin.on("end", () => process.exit(0));
  log(`MCP server ${VERSION} ready`);
}
