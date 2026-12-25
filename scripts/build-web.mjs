// Builds the web page (web/try.html and src/web) into web/dist. With --examples it asks GitHub again for the lines the
// page opens with, so that they show at once and cost a visitor nothing. That needs GITHUB_TOKEN.
import * as esbuild from "esbuild";
import * as fs from "node:fs";
import * as path from "node:path";
import { createRequire } from "node:module";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const at = (...p) => path.join(root, ...p);
const LINES = [
  ["requests", "https://github.com/psf/requests/blob/76dfda3dbbe33933fa68700320ad889a3b97aa6a/src/requests/auth.py#L300"],
  ["Gin", "https://github.com/gin-gonic/gin/blob/dd330f4d351a98936b2845097d7be21759bdea19/binding/form_mapping.go#L478"],
  ["Express", "https://github.com/expressjs/express/blob/43fca52d28a422c8be48fd489cbd4f2d6152bab6/lib/response.js#L719"],
  ["Preact", "https://github.com/preactjs/preact/blob/de320a8d1ddda6a1b67713479366f9d66c236ff9/compat/src/render.js#L241"],
  ["jQuery", "https://github.com/jquery/jquery/blob/1bb74a971d615351d3b9af62ef8a0f0e4b1a6286/src/ajax.js#L766"],
  ["Koa", "https://github.com/koajs/koa/blob/87a110705c2e108d30cc87bb8e4468eb34904e45/lib/response.js#L638"],
];
// The reader shares files with the CLI. The parts that need Node are never called here.
const noNode = { name: "no-node", setup(b) { b.onResolve({ filter: /^node:/ }, (a) => ({ path: a.path, namespace: "none" })); b.onLoad({ filter: /.*/, namespace: "none" }, () => ({ contents: "module.exports = {}", loader: "js" })); } };

if (process.argv.includes("--examples")) {
  const tmp = at("web/dist/ask.cjs");
  await esbuild.build({ entryPoints: [at("src/web/ask.ts")], bundle: true, platform: "node", format: "cjs", outfile: tmp, logLevel: "error" });
  const { ask, parseLink } = createRequire(import.meta.url)(tmp);
  const all = {};
  for (const [, url] of LINES) {
    const l = parseLink(url), a = await ask(l, { token: process.env.GITHUB_TOKEN });
    all[`${l.owner}/${l.repo}/${l.rest.join("/")}#L${l.line}`.toLowerCase()] = a;
    console.log(`${a.repo} ${a.path}:${a.line}  ${a.decision?.why[0]?.text.slice(0, 90) ?? "(no reason)"}`);
  }
  fs.writeFileSync(at("web/examples.json"), JSON.stringify(all, null, 1) + "\n");
  fs.rmSync(tmp);
}
const examples = JSON.parse(fs.readFileSync(at("web/examples.json"), "utf8"));
await esbuild.build({ entryPoints: [at("src/web/page.ts")], bundle: true, platform: "browser", target: "es2020", format: "iife", minify: true, outfile: at("web/dist/try.js"), plugins: [noNode], define: { "process.env": "{}" }, legalComments: "none", logLevel: "info" });
// The box on ctrlwhy.web.app/came-back that looks through any public repository.
await esbuild.build({ entryPoints: [at("src/web/repo.ts")], bundle: true, platform: "browser", target: "es2020", format: "iife", globalName: "CtrlWhyPackages", minify: true, outfile: at("web/dist/packages.js"), plugins: [noNode], define: { "process.env": "{}" }, legalComments: "none", logLevel: "info" });
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
const list = LINES.map(([name, url]) => {
  const p = new URL(url), a = Object.entries(examples).find(([k]) => `/${k}` === (p.pathname.replace("/blob/", "/") + p.hash).toLowerCase())?.[1];
  if (!a) throw new Error(`No example for ${url}. Run with --examples.`);
  return `<li><a href="${p.pathname}${p.hash}">${name}<code>${esc(a.code.find((c) => c.n === a.line).text.trim())}</code></a></li>`;
}).join("");
const html = fs.readFileSync(at("web/try.html"), "utf8");
if (!html.includes("<!--EXAMPLES-->")) throw new Error("web/try.html lost its EXAMPLES mark");
fs.writeFileSync(at("web/dist/try.html"), html.replace("<!--EXAMPLES-->", list));
console.log("web/dist is ready");
