// The web page finds a line's commit without git. It has to agree with git.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { createRequire } from "node:module";
import { before, describe, it } from "node:test";
import * as esbuild from "esbuild";
import { ROOT, tempDir } from "./fixture.mjs";

const require = createRequire(import.meta.url);
let W, A;
before(async () => {
  const dir = tempDir("web");
  for (const f of ["blame", "ask"]) await esbuild.build({ entryPoints: [path.join(ROOT, `src/web/${f}.ts`)], bundle: true, platform: "node", format: "cjs", outfile: path.join(dir, `${f}.cjs`), logLevel: "error" });
  W = require(path.join(dir, "blame.cjs")); A = require(path.join(dir, "ask.cjs"));
});

function repo() {
  const dir = tempDir("blame");
  let day = 1;
  const git = (...a) => { const at = `2026-01-${String(Math.min(day, 28)).padStart(2, "0")}T10:00:00Z`; return execFileSync("git", ["-C", dir, "-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...a], { encoding: "utf8", env: { ...process.env, GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at } }); };
  const commit = (file, lines, msg) => { fs.writeFileSync(path.join(dir, file), lines.join("\n") + "\n"); git("add", "-A"); git("commit", "-qm", msg); day++; return git("rev-parse", "HEAD").trim(); };
  git("init", "-q", "-b", "main");
  const show = (s) => { try { return execFileSync("git", ["-C", dir, "show", s], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); } catch { return null; } };
  const h = {
    commits: async (p, ref, page) => git("log", "--format=%H %P", ref, "--", p).trim().split("\n").filter(Boolean).map((l) => { const [sha, ...parents] = l.split(" "); return { sha, parents }; }).slice((page - 1) * 100, page * 100),
    text: async (p, ref) => show(`${ref}:${p}`),
    renamedFrom: async (sha, p) => git("show", "-M", "--name-status", "--format=", sha).split("\n").map((l) => l.split("\t")).find((x) => /^R/.test(x[0]) && x[2] === p)?.[1] ?? null,
  };
  const real = (file) => { const by = []; for (const l of git("blame", "-w", "--porcelain", "HEAD", "--", file).split("\n")) { const m = l.match(/^([0-9a-f]{40}) \d+ (\d+)/); if (m) by[Number(m[2])] = m[1]; } return by; };
  return { dir, git, commit, h, real };
}

describe("finding a line's commit without git", () => {
  it("agrees with git blame through edits, moves, spacing, a rename and a side branch", async () => {
    const r = repo();
    r.commit("a.js", ["const a = 1;", "", "function f() {", "  return a;", "}"], "start");
    r.commit("a.js", ["const a = 1;", "const b = 2;", "", "function f() {", "  return a;", "}"], "b");
    r.commit("a.js", ["const a = 1;", "const b = 2;", "", "function f() {", "\treturn a;", "}", "", "function g() {", "  return b;", "}"], "g, and tabs");
    r.git("checkout", "-qb", "side", "HEAD~1");
    r.commit("a.js", ["// notes", "const a = 1;", "const b = 2;", "", "function f() {", "  return a;", "}"], "side: notes");
    r.git("checkout", "-q", "main");
    r.git("merge", "-q", "--no-edit", "-X", "ignore-all-space", "side");
    r.git("mv", "a.js", "b.js"); r.git("commit", "-qm", "rename");
    const now = fs.readFileSync(path.join(r.dir, "b.js"), "utf8").trimEnd().split("\n");
    r.commit("b.js", [...now, "", "module.exports = { f, g };"], "exports");
    const real = r.real("b.js"), lines = fs.readFileSync(path.join(r.dir, "b.js"), "utf8").trimEnd().split("\n");
    for (let n = 1; n <= lines.length; n++) {
      if (!/\w/.test(lines[n - 1])) continue; // a diff may match either of two blank lines or lone brackets
      const got = await W.blame(r.h, "b.js", "HEAD", n);
      assert.equal(got.commit.sha, real[n], `line ${n}: ${JSON.stringify(lines[n - 1])}`);
    }
    assert.equal((await W.blame(r.h, "b.js", "HEAD", 2)).path, "a.js");
  });

  it("goes back past the first hundred versions", async () => {
    const pages = 230, sha = (i) => String(i).padStart(40, "0");
    const all = Array.from({ length: pages }, (_, i) => ({ sha: sha(pages - i), parents: i === pages - 1 ? [] : [sha(pages - i - 1)] }));
    const h = { commits: async (_p, _r, page) => all.slice((page - 1) * 100, page * 100), text: async (_p, ref) => { const n = ref === "HEAD" ? pages : Number(ref); return `v${n}\n${n >= 17 ? "kept\n" : ""}end\n`; }, renamedFrom: async () => null };
    assert.equal((await W.blame(h, "f", "HEAD", 2)).commit.sha, sha(17));
    assert.equal((await W.blame(h, "f", "HEAD", 1)).commit.sha, sha(230));
    assert.equal((await W.blame(h, "f", "HEAD", 3)).commit.sha, sha(1));
    assert.equal(await W.blame(h, "f", "HEAD", 99), null);
  });

  it("finds what a reformatted line was before", () => {
    assert.equal(W.rewrittenFrom(["a", 'const name = "x";', "b"], ["a", "var name = 'x'", "b"], 1), 1);
    assert.equal(W.rewrittenFrom(["a", "return total;", "b"], ["a", "open(file)", "b"], 1), -1);
  });

  it("reads GitHub links, and says what is wrong with the others", () => {
    const at = (s) => { const l = A.parseLink(s); return [l.owner, l.repo, l.rest.join("/"), l.line, l.end]; };
    assert.deepEqual(at("https://github.com/psf/requests/blob/main/src/a.py#L300"), ["psf", "requests", "main/src/a.py", 300, undefined]);
    assert.deepEqual(at(" github.com/o/r.js/blame/v1/a%20b.js?plain=1#L5C3-L9C2 "), ["o", "r.js", "v1/a b.js", 5, 9]);
    assert.deepEqual(at("/o/r/blob/main/x.js#L2-L4"), ["o", "r", "main/x.js", 2, 4]);
    assert.throws(() => A.parseLink("https://github.com/o/r/blob/main/x.js"), { kind: "line" });
    assert.throws(() => A.parseLink("https://github.com/o/r"), { kind: "link" });
  });
});
