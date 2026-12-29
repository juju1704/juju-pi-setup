#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const args = process.argv.slice(2);
const mode = args.includes("--check") ? "check" : args.includes("--revert") ? "revert" : "install";
const rootArg = args.indexOf("--root");

function packageRoot() {
  if (rootArg !== -1 && args[rootArg + 1]) return args[rootArg + 1];
  if (process.env.OPENMAUSBOT_DIR) return process.env.OPENMAUSBOT_DIR;
  const globalRoot = execFileSync("npm", ["root", "-g"], { encoding: "utf8" }).trim();
  const at = join(globalRoot, "openmausbot");
  if (existsSync(join(at, "dist-server"))) return at;
  throw new Error("openmausbot not found; pass --root <package dir>");
}

const ROOT = packageRoot();
const SERVER = join(ROOT, "dist-server");
const HOME = process.env.HOME ?? ".";
let PACKAGE_VERSION = "unknown";
try {
  PACKAGE_VERSION = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version || "unknown";
} catch {}
const SNAPSHOT = join(HOME, ".openmausbot-server", "patches", "pi-bot-profile", "pristine", PACKAGE_VERSION);
const MARKER = "/*omb-pi-bot-profile*/";
const PI_ARGS_ANCHOR = 'PI_ARGS=["--mode","rpc","--no-session"]';
const PI_ARGS_FIND = /PI_ARGS=\["--mode","rpc","--no-session"\]/;
const PI_ARGS_REPLACE =
  'PI_ARGS=["--mode","rpc","--no-session",...(()=>{try{let c=JSON.parse(require("node:fs").readFileSync(require("node:path").join(require("node:os").homedir(),".openmausbot-server","pi-bot-profile.json"),"utf8"));return c.enabled?["--no-extensions",...c.extensions.flatMap(x=>["-e",x])]:[]}catch{return[]}})()]' +
  MARKER;
const PI_TURN_FIND = /function piTurnArgs\(dir\)\{return (mkdirSync\d+)\(dir,\{recursive:!0,mode:448\}\),\["--mode","rpc","--session-dir",dir\]\}/;
const PI_TURN_REPLACE = (mkdir) =>
  `function piTurnArgs(dir){return ${mkdir}(dir,{recursive:!0,mode:448}),["--mode","rpc","--session-dir",dir,...PI_ARGS.slice(3)]}`;

function listServerFiles(dir = SERVER, out = []) {
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules") listServerFiles(full, out);
    } else if (entry.isFile() && entry.name.endsWith(".js")) out.push(full);
  }
  return out;
}

const hits = listServerFiles().filter((file) => {
  try {
    const text = readFileSync(file, "utf8");
    return text.includes(MARKER) || text.includes(PI_ARGS_ANCHOR);
  } catch { return false; }
});
if (hits.length !== 1) {
  throw new Error("anchor expected in 1 file, found " + hits.length + ": " + PI_ARGS_ANCHOR);
}
const TARGET = hits[0];
const text = readFileSync(TARGET, "utf8");
const rel = TARGET.slice(ROOT.length + 1);

function checkSyntaxText(source) {
  const dir = mkdtempSync(join(tmpdir(), "omb-pi-bot-profile-"));
  const file = join(dir, "bundle.mjs");
  try {
    writeFileSync(file, source);
    execFileSync(process.execPath, ["--check", file], { stdio: "pipe" });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err?.stderr ?? err?.message ?? err).trim().split("\n").slice(0, 5).join("\n") };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function checkSyntaxFile(file) {
  try {
    execFileSync(process.execPath, ["--check", file], { stdio: "pipe" });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err?.stderr ?? err?.message ?? err).trim().split("\n").slice(0, 5).join("\n") };
  }
}

const current = checkSyntaxFile(TARGET);
if (!current.ok && mode !== "revert") {
  console.error("broken: " + rel + " đang lỗi cú pháp — không ghi gì:\n" + current.error);
  process.exit(2);
}

function snapshotPath(file) {
  return join(SNAPSHOT, file.slice(ROOT.length + 1));
}

if (mode === "revert") {
  const pristine = snapshotPath(TARGET);
  if (!existsSync(pristine)) {
    console.log("no pristine snapshot; nothing reverted");
    process.exitCode = 1;
  } else {
    const restored = readFileSync(pristine);
    const syntax = checkSyntaxText(restored);
    if (!syntax.ok) {
      console.error("pristine snapshot không parse được:\n" + syntax.error);
      process.exitCode = 2;
    } else {
      writeFileSync(TARGET, restored);
      console.log("reverted " + rel);
    }
  }
} else {
  const patched = text.includes(MARKER) && text.includes("PI_ARGS.slice(3)");
  if (patched) {
    console.log("already patched: " + rel + " (" + PACKAGE_VERSION + ")");
    if (mode === "check") console.log("check: 0 pending");
  } else if (mode === "check") {
    console.log("would patch: " + rel + " (" + PACKAGE_VERSION + ")");
    console.log("check: 1 pending");
  } else {
    if (text.split(PI_ARGS_ANCHOR).length - 1 !== 1) throw new Error("PI_ARGS anchor is not unique");
    if (!PI_TURN_FIND.test(text)) throw new Error("piTurnArgs anchor not found");
    const candidate = text
      .replace(PI_ARGS_FIND, () => PI_ARGS_REPLACE)
      .replace(PI_TURN_FIND, (_, mkdir) => PI_TURN_REPLACE(mkdir));
    const syntax = checkSyntaxText(candidate);
    if (!syntax.ok) {
      console.error("bản vá sinh mã không parse được — không ghi:\n" + syntax.error);
      process.exit(2);
    }
    const snap = snapshotPath(TARGET);
    if (!existsSync(snap)) {
      mkdirSync(dirname(snap), { recursive: true });
      copyFileSync(TARGET, snap);
    }
    writeFileSync(TARGET, candidate);
    const after = checkSyntaxFile(TARGET);
    if (!after.ok) {
      copyFileSync(snap, TARGET);
      console.error("ghi xong nhưng lỗi cú pháp → đã khôi phục:\n" + after.error);
      process.exit(2);
    }
    console.log("patched " + rel + " (" + PACKAGE_VERSION + ")");
  }
}
