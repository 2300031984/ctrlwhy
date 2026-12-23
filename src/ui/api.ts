// The app's API, shared by the local web app (ctrlwhy ui) and the VS Code panel. Plain JSON in, JSON out.
import { execFileSync } from "node:child_process";
import { check } from "../core/guard";
import { deleteRule, setRule, upsertRule } from "../core/learn";
import type { Memory } from "../core/memory";
import { VERSION } from "../core/util";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export async function api(m: Memory, method: string, p: Json): Promise<unknown> {
  switch (method) {
    case "status": {
      const s = m.state();
      const rules = m.store.rules();
      return {
        version: VERSION, root: m.root, name: m.root.split(/[\\/]/).pop(), remote: m.remote, state: s,
        rules: { accepted: rules.filter((r) => r.status === "accepted").length, proposed: rules.filter((r) => r.status === "proposed").length },
        sessions: m.store.sessions().length,
      };
    }
    case "recent": return m.recent(Number(p.limit) || 30);
    case "search": return m.search(String(p.query || ""), Number(p.limit) || 20);
    case "why": return m.why({ file: p.file, line: p.line ? Number(p.line) : undefined, endLine: p.endLine ? Number(p.endLine) : undefined, commit: p.commit });
    case "context": return m.context({ files: Array.isArray(p.files) ? p.files : [String(p.files || "")], task: p.task });
    case "history": return m.history(String(p.path || ""), Number(p.limit) || 30);
    case "decision": return m.decision(String(p.id)) || m.decisionForSha(String(p.id)) || null;
    case "rules": return m.store.rules();
    case "rule.set": return setRule(m.store, String(p.id), { status: p.status, text: p.text, paths: Array.isArray(p.paths) ? p.paths.map(String) : undefined, why: p.why });
    case "rule.add": return upsertRule(m.store, { text: String(p.text || ""), paths: p.paths || [], why: p.why, origin: "user", status: "accepted", evidence: [{ kind: "user", quote: String(p.text || ""), at: new Date().toISOString() }] }).rule;
    case "rule.delete": return deleteRule(m.store, String(p.id));
    case "sessions": return m.store.sessions().slice(-50).reverse();
    case "session": return { summary: m.store.sessions().find((s) => s.id === p.id), events: m.store.events(String(p.id)).slice(-400) };
    case "check": return check(m, { staged: Boolean(p.staged) });
    case "sync": return m.sync({ github: p.github !== false });
    case "files": {
      const out = execFileSync("git", ["ls-files"], { cwd: m.root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, windowsHide: true });
      const q = String(p.query || "").toLowerCase();
      return out.split("\n").filter((f) => f && (!q || f.toLowerCase().includes(q))).slice(0, 50);
    }
    default: throw new Error(`Unknown method ${method}`);
  }
}
