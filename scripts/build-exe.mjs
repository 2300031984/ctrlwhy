// Builds release/ctrlwhy.exe (or release/ctrlwhy on Linux/macOS): the CLI inside a copy of Node.js, so it runs on a
// machine without Node installed. Uses Node's single executable application support.
import { execFileSync, execSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const out = path.join(root, "release");
const work = path.join(root, "build", "sea");
fs.mkdirSync(out, { recursive: true });
fs.mkdirSync(work, { recursive: true });

const exeName = process.platform === "win32" ? "ctrlwhy.exe" : "ctrlwhy";
const exe = path.join(out, exeName);
const blob = path.join(work, "ctrlwhy.blob");
const config = path.join(work, "sea-config.json");
// The CLI bundle without its shebang line (a SEA main script is plain CommonJS).
const main = path.join(work, "cli.cjs");
fs.writeFileSync(main, fs.readFileSync(path.join(root, "dist", "cli.js"), "utf8").replace(/^#!.*\n/, ""));
fs.writeFileSync(config, JSON.stringify({ main, output: blob, disableExperimentalSEAWarning: true, useCodeCache: false, useSnapshot: false }));

execFileSync(process.execPath, ["--experimental-sea-config", config], { stdio: "inherit" });
fs.copyFileSync(process.execPath, exe);
if (process.platform === "darwin") execFileSync("codesign", ["--remove-signature", exe]);
// The copied node.exe carries Node's signature; injecting the blob invalidates it, which postject warns about.
const postject = ["npx", "--yes", "postject@1.0.0-alpha.6", exe, "NODE_SEA_BLOB", blob, "--sentinel-fuse", "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2", ...(process.platform === "darwin" ? ["--macho-segment-name", "NODE_SEA"] : [])];
execSync(postject.map((x) => (/[\s"]/.test(x) ? `"${x}"` : x)).join(" "), { stdio: "inherit" });
if (process.platform === "darwin") execFileSync("codesign", ["--sign", "-", exe]);
console.log(`Built ${exe} (${(fs.statSync(exe).size / 1e6).toFixed(1)} MB)`);
