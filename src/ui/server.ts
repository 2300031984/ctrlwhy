// `ctrlwhy ui`: the Ctrl+Why app in your browser. Listens on 127.0.0.1 only, on a random port, and every request must
// carry the one-time token from the URL, so nothing else on the machine or network can read the memory.
import { execFile } from "node:child_process";
import * as crypto from "node:crypto";
import * as http from "node:http";
import type { Memory } from "../core/memory";
import APP from "./app.html";
import MARK_WHITE from "./mark-white.b64";
import { api } from "./api";

export function appHtml(mode: "web" | "vscode", extra: Record<string, unknown> = {}, nonce?: string): string {
  // JSON inside a <script>: escape "<" so no value can close the tag.
  const boot = `window.CTRLWHY_MODE=${JSON.stringify(mode)};window.CTRLWHY_BOOT=${JSON.stringify(extra).replace(/</g, "\\u003c")};`;
  let html = APP.replace("/*__CTRLWHY_BOOT__*/", boot).replace("__MARK_WHITE__", `data:image/png;base64,${MARK_WHITE.trim()}`);
  if (nonce) html = html.replace(/<script>/g, `<script nonce="${nonce}">`);
  return html;
}

function openBrowser(url: string): void {
  const cmd = process.platform === "win32" ? "cmd" : process.platform === "darwin" ? "open" : "xdg-open";
  const args = process.platform === "win32" ? ["/c", "start", "", url.replace(/&/g, "^&")] : [url];
  execFile(cmd, args, { windowsHide: true }, () => {});
}

export function startUi(m: Memory, o: { port?: number; open?: boolean }): Promise<void> {
  const token = crypto.randomBytes(18).toString("base64url");
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    const send = (code: number, body: string, type = "application/json; charset=utf-8") => {
      res.writeHead(code, { "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "content-security-policy": "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'" });
      res.end(body);
    };
    // Only this machine, and only someone holding the token (the browser this command opened).
    const host = (req.headers.host || "").split(":")[0];
    if (host !== "127.0.0.1" && host !== "localhost") return send(403, '{"error":"forbidden host"}');
    if (url.pathname === "/") {
      if (url.searchParams.get("t") !== token) return send(403, "Open the link printed by `ctrlwhy ui`.", "text/plain");
      return send(200, appHtml("web", { token }), "text/html; charset=utf-8");
    }
    if (url.pathname === "/api" && req.method === "POST") {
      if (req.headers["x-ctrlwhy-token"] !== token) return send(403, '{"error":"bad token"}');
      let body = "";
      req.on("data", (c) => { body += c; if (body.length > 2_000_000) req.destroy(); });
      req.on("end", async () => {
        try {
          const { method, params } = JSON.parse(body || "{}");
          send(200, JSON.stringify({ result: await api(m, String(method), params || {}) }));
        } catch (e) {
          send(200, JSON.stringify({ error: (e as Error).message }));
        }
      });
      return;
    }
    send(404, '{"error":"not found"}');
  });
  return new Promise((resolve) => {
    server.listen(o.port || 0, "127.0.0.1", () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : o.port;
      const url = `http://127.0.0.1:${port}/?t=${token}`;
      process.stdout.write(`Ctrl+Why is open at ${url}\nPress Ctrl+C to stop.\n`);
      if (o.open !== false) openBrowser(url);
      resolve();
    });
  });
}
