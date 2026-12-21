#!/usr/bin/env node
/**
 * patch-openmausbot-pi-subagents.mjs
 *
 * Make OpenMausBot record Pi subagent children as messages (kind="subagent")
 * so the chat shows the "N subagents" list/timeline for piAgent bots, the same
 * way it already does for Claude Code.
 *
 * Pi's subagent tool (npm:pi-subagents) talks through the pi RPC stream:
 *   - tool_execution_start/end { toolName: "subagent", args, result.details }
 *     gives label/agent/model/task and runId/asyncId; async runs return at once.
 *   - extension_ui_request setWidget widgetKey="subagent-async" carries
 *     PI_SUBAGENT_ASYNC_JSON snapshots (per-run/per-child state, current tool).
 *   - message_end role="custom" customType="subagent-notify" reports terminal
 *     status + result preview (runs[].runId/status).
 * pi-subagents-bridge.js turns those into OpenMausBot runtime events:
 *   subagent.started / subagent.updated / subagent.completed
 * which createSubagentMessages() already persists and renders.
 *
 * Re-run after every npm i -g openmausbot. Bundle chunk hashes change; the
 * patch locates its target file through an anchor that survives upgrades.
 *
 * Guard: the bridge source is inserted into plain bundle CODE (never into a
 * template literal), and the candidate bundle is parsed with `node --check`
 * BEFORE it is written. A target that already fails to parse is reported as
 * broken with a non-zero exit — never as "already patched" — because a bundle
 * that cannot load means the service cannot start.
 *
 * Usage:
 *   node patch-openmausbot-pi-subagents.mjs            # same as --install
 *   node patch-openmausbot-pi-subagents.mjs --check
 *   node patch-openmausbot-pi-subagents.mjs --install
 *   node patch-openmausbot-pi-subagents.mjs --revert
 *   node patch-openmausbot-pi-subagents.mjs --root /path/to/openmausbot
 */

import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const mode = args.includes("--check")
  ? "check"
  : args.includes("--revert")
    ? "revert"
    : "install";
const rootArg = args.indexOf("--root");

function packageRoot() {
  if (rootArg !== -1 && args[rootArg + 1]) return args[rootArg + 1];
  if (process.env.OPENMAUSBOT_DIR) return process.env.OPENMAUSBOT_DIR;
  try {
    const globalRoot = execFileSync("npm", ["root", "-g"], { encoding: "utf8" }).trim();
    const at = join(globalRoot, "openmausbot");
    if (existsSync(join(at, "dist-server"))) return at;
  } catch {}
  throw new Error("openmausbot not found; pass --root <package dir>");
}

const ROOT = packageRoot();
const SERVER = join(ROOT, "dist-server");
const HERE = dirname(fileURLToPath(import.meta.url));
const BRIDGE_FILE = join(HERE, "pi-subagents-bridge.js");
let PACKAGE_VERSION = "unknown";
try {
  PACKAGE_VERSION = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version || "unknown";
} catch {}
const SNAPSHOT = join(
  process.env.HOME ?? ".",
  ".openmausbot-server",
  "patches",
  "pi-subagents",
  "pristine",
  PACKAGE_VERSION,
);

const LOCATE = "let onEvent=evt=>{if(!settled2)switch(evt.type){";
const FINISH_RUN = "finishRun=()=>{let sr=endStopReason;";
const FINISH_RUN_REPLACE = "finishRun=()=>{if(__piSubBridge&&__piSubBridge.hasRunning()&&endStopReason!==\"error\"&&endStopReason!==\"failed\"&&!stopRequested)return;let sr=endStopReason;";
const MARKER = "/*omb-pi-subagents-bridge*/";

if (!existsSync(BRIDGE_FILE)) {
  throw new Error("missing bridge source: " + BRIDGE_FILE);
}
const BRIDGE = readFileSync(BRIDGE_FILE, "utf8").trimEnd();
const INSERT = BRIDGE + "\n" + MARKER + "\nlet onEvent=evt=>{!settled2&&__piSubBridge(evt);if(!settled2)switch(evt.type){";

function listServerFiles(dir = SERVER, out = []) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules") listServerFiles(full, out);
    } else if (entry.isFile() && entry.name.endsWith(".js")) {
      out.push(full);
    }
  }
  return out;
}

const SERVER_FILES = listServerFiles();
const hits = SERVER_FILES.filter((file) => {
  try {
    const t = readFileSync(file, "utf8");
    return t.includes(MARKER) || t.includes(LOCATE);
  } catch {
    return false;
  }
});
if (hits.length !== 1) {
  throw new Error("anchor expected in 1 file, found " + hits.length + ": " + LOCATE);
}
const TARGET = hits[0];
const finishHits = hits.filter((file) => { try { return readFileSync(file, "utf8").includes(FINISH_RUN); } catch { return false; } });

function snapshotPath(file) {
  return join(SNAPSHOT, file.slice(ROOT.length + 1));
}

function snapshot(file) {
  const target = snapshotPath(file);
  if (existsSync(target)) return;
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(file, target);
}

const text = readFileSync(TARGET, "utf8");
const rel = TARGET.slice(ROOT.length + 1);

function syntaxDetail(err) {
  const raw = String(err?.stderr ?? err?.message ?? err ?? "syntax error");
  return raw
    .trim()
    .split("\n")
    .filter((line) => line && !line.includes("This is a feature of the Node.js"))
    .slice(0, 5)
    .join("\n");
}

/** Parse a candidate bundle before it can reach dist-server. */
function checkSyntaxText(source) {
  const dir = mkdtempSync(join(tmpdir(), "omb-pi-subagents-"));
  const file = join(dir, "bundle.mjs");
  try {
    writeFileSync(file, source);
    execFileSync(process.execPath, ["--check", file], { stdio: "pipe" });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: syntaxDetail(err) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Parse a file as it sits on disk (same parser, real path, real extension). */
function checkSyntaxFile(file) {
  try {
    execFileSync(process.execPath, ["--check", file], { stdio: "pipe" });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: syntaxDetail(err) };
  }
}

// A bundle that does not parse is an incident, not a patch state: it can never
// be reported as "already patched". --revert below is the repair path.
const current = checkSyntaxFile(TARGET);
if (!current.ok && mode !== "revert") {
  console.error("broken: " + rel + " đang lỗi cú pháp — không ghi gì:\n" + current.error);
  console.error("  (cài lại openmausbot, hoặc chạy --revert trước khi vá lại)");
  process.exit(2);
}

if (mode === "revert") {
  const pristine = snapshotPath(TARGET);
  if (!existsSync(pristine)) {
    console.log("no pristine snapshot; nothing reverted");
    process.exitCode = 1;
  } else {
    const restored = readFileSync(pristine);
    const checkRestored = checkSyntaxText(restored);
    if (!checkRestored.ok) {
      console.error("pristine snapshot cũng không parse được — không khôi phục:\n" + checkRestored.error);
      process.exitCode = 2;
    } else {
      writeFileSync(TARGET, restored);
      const after = checkSyntaxFile(TARGET);
      console.log(
        "reverted " + rel + (current.ok ? "" : " (target was broken)") + (after.ok ? "" : " — still broken"),
      );
      if (!after.ok) {
        console.error(after.error);
        process.exitCode = 2;
      }
    }
  }
} else {
  const patched = text.includes(MARKER) || text.includes("/*omb-pi-subagents-bridge*/");
  if (patched && text.includes("__piSubBridge")) {
    console.log("already patched: " + rel + " (" + PACKAGE_VERSION + ")");
  } else if (mode === "check") {
    console.log("would patch: " + rel + " (" + PACKAGE_VERSION + ")");
  } else {
    if (finishHits.length !== 1 || finishHits[0] !== TARGET) {
      throw new Error("finishRun anchor expected once in target, found " + finishHits.length);
    }
    const count = text.split(LOCATE).length - 1;
    if (count !== 1) {
      throw new Error("locate appears " + count + " times in " + TARGET);
    }
    if (text.split(FINISH_RUN).length - 1 !== 1) {
      throw new Error("finishRun anchor is not unique in " + TARGET);
    }
    // Function replacers: the bridge source is arbitrary JS and must be inserted
    // literally, never interpreted as a "$&" / "$1" substitution pattern.
    const candidate = text
      .replace(LOCATE, () => INSERT)
      .replace(FINISH_RUN, () => FINISH_RUN_REPLACE);
    const syntax = checkSyntaxText(candidate);
    if (!syntax.ok) {
      console.error("bản vá sinh mã không parse được — không ghi:\n" + syntax.error);
      process.exit(2);
    }
    snapshot(TARGET);
    writeFileSync(TARGET, candidate);
    const after = checkSyntaxFile(TARGET);
    if (!after.ok) {
      copyFileSync(snapshotPath(TARGET), TARGET);
      console.error("ghi xong nhưng không parse được → đã khôi phục bản gốc:\n" + after.error);
      process.exit(2);
    }
    console.log("patched " + rel + " (" + PACKAGE_VERSION + ")");
  }
}

if (mode === "check") {
  console.log("check: " + (text.includes("__piSubBridge") ? 0 : 1) + " pending");
}
if (mode === "install") {
  console.log("verify syntax: node --check " + TARGET);
  console.log("restart: systemctl --user restart openmausbot");
}
