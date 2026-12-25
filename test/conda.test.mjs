import assert from "node:assert/strict";
import * as path from "node:path";
import { describe, it } from "node:test";
import { createRequire } from "node:module";
import { ROOT, makeRepo, tempDir } from "./fixture.mjs";

process.env.CTRLWHY_HOME = tempDir("home");
process.env.CTRLWHY_GITHUB = "off";
const require = createRequire(import.meta.url);
const A = require(path.join(ROOT, "dist", "lib.js"));

describe("reading Conda manifests", () => {
  it("notices removed Conda packages in environment.yml, not channels", async () => {
    const repo = makeRepo();
    const manifest = (deps, channels) => repo.write("environment.yml", `name: demo\nchannels:\n${channels.join("\n")}\ndependencies:\n  - python=3.11\n${deps.join("\n")}\n  - pip:\n    - pip\n`);
    manifest([
      "  - numpy=1.26",
      "  - conda-forge::pytorch>=2.1",
      "  - scipy=1.11",
      "    - requests==2.31",
      "    - flask>=2.3",
    ], ["  - conda-forge", "  - defaults"]);
    repo.commit("Add Conda dependencies");
    manifest([], ["  - defaults"]);
    repo.commit("Drop numpy, pytorch, scipy, requests and flask\n\nThe image uses the system packages now, so we no longer need these packages.", "Bob");
    const mem = await A.Memory.open(repo.dir, { github: "off" });
    await mem.sync();
    manifest([
      "  - numpy=1.27",
      "  - conda-forge::pytorch>=2.2",
      "  - scipy=1.12",
      "    - requests==2.32",
      "    - flask>=2.4",
      "  - newpkg=1.0",
    ], ["  - conda-forge", "  - defaults"]);
    const back = (await A.check(mem)).findings.filter((f) => /^Adds back/.test(f.message));
    assert.deepEqual(back.map((f) => f.line).sort(), ["flask", "numpy", "pytorch", "requests", "scipy"]);
    for (const f of back) {
      assert.equal(f.file, "environment.yml");
      assert.equal(f.level, "warn");
      assert.match(f.message, /Why: "The image uses the system packages now, so we no longer need these packages/);
    }
  });
});
