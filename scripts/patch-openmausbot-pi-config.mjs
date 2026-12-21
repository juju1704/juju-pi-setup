#!/usr/bin/env node
/**
 * patch-openmausbot-pi-config.mjs
 *
 * Make the Pi process spawned by OpenMausBot run with the same configuration as
 * `pi` started in a terminal (~/.pi/agent), by turning the private pi-own folder
 * off entirely: ownPiAgentDir() returns null, which MausBot already reads as
 * "turns use your own ~/.pi/agent". No copies, no symlinks, nothing to refresh —
 * the spawned pi *is* the terminal pi, with every npm package, skill and
 * extension.
 *
 * Why the previous approach (symlinking ~/.pi/agent into providers/pi-own/<id>/
 * agent) was dropped: pi locks auth.json/trust.json/models-store.json with
 * mkdir(<path>.lock). Through a symlink that write lands outside the folder
 * MausBot mounts writable for the bot box, so pi died at startup with EROFS
 * before the first prompt and every turn failed with "failed: unknown".
 *
 * Trade-off: MausBot can no longer inject a model into a private models.json, so
 * every bot runs the ~/.pi/agent default model and providers.
 *
 * The npm package ships compiled bundles, so this rewrites them in place and
 * keeps a pristine copy per version for --revert. Re-run after every
 * `npm i -g openmausbot`.
 *
 * Guard: every candidate bundle is parsed with `node --check` BEFORE it is
 * written (a replacement can never leave a syntactically broken dist-server),
 * and a target that already fails to parse is reported as broken with a
 * non-zero exit instead of being called "already" — a broken bundle means the
 * service cannot start, not that the patch is in place.
 *
 * Usage:
 *   node patch-openmausbot-pi-config.mjs            # same as --install
 *   node patch-openmausbot-pi-config.mjs --check    # report, change nothing
 *   node patch-openmausbot-pi-config.mjs --install  # apply bundle + live pi-own dirs
 *   node patch-openmausbot-pi-config.mjs --revert   # restore the pristine bundle
 *   node patch-openmausbot-pi-config.mjs --root /path/to/openmausbot [--install]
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

const args = process.argv.slice(2);
const mode = args.includes("--check")
  ? "check"
  : args.includes("--revert")
    ? "revert"
    : "install";
const rootArg = args.indexOf("--root");
const SCAN_LIMIT = 400;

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

const HOME = process.env.HOME ?? ".";
const ROOT = packageRoot();
const SERVER = join(ROOT, "dist-server");
let PACKAGE_VERSION = "unknown";
try {
  PACKAGE_VERSION = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version || "unknown";
} catch {}
const SNAPSHOT = join(
  HOME,
  ".openmausbot-server",
  "patches",
  "pi-config",
  "pristine",
  PACKAGE_VERSION,
);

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
const resolveCache = new Map();
function targetFile(edit) {
  if (edit.file) return edit.file;
  if (resolveCache.has(edit.id)) return resolveCache.get(edit.id);
  const hits = SERVER_FILES.filter((file) => {
    try {
      return readFileSync(file, "utf8").includes(edit.locate);
    } catch {
      return false;
    }
  });
  if (hits.length === 1) {
    resolveCache.set(edit.id, hits[0]);
    return hits[0];
  }
  return {
    error:
      hits.length === 0
        ? `anchor not found: ${edit.locate}`
        : `anchor is not unique (${hits.length} files): ${edit.locate}`,
  };
}

const EDITS = [
  {
    // Returning null is a state MausBot already supports ("turns use your own
    // ~/.pi/agent"). The rest of ownPiAgentDir stays as unreachable code, so
    // --revert remains a single snapshot restore.
    id: "pi turns use the terminal ~/.pi/agent",
    locate: "function ownPiAgentDir(env,instanceId,dataDir=DATA_DIR,teamCloud=engineHomes.active()){",
    marker: "/*omb-pi-terminal-agent*/",
    // Minified identifiers get a new numeric suffix on bundle rebuilds
    // (e.g. mkdirSync34 -> mkdirSync35), so match the suffix generically.
    find: /try\{if\((mkdirSync\d+)\(own,\{recursive:!0,mode:448\}\),/,
    replace: "try{return null/*omb-pi-terminal-agent*/;if($1(own,{recursive:!0,mode:448}),",
  },
  {
    id: "settingsText keeps full settings.json",
    locate: "function ownPiAgentDir(env,instanceId,dataDir=DATA_DIR,teamCloud=engineHomes.active()){",
    marker: "/*omb-pi-full-config*/",
    // key2 / other minified names can be renumbered; match them generically.
    find: /let kept=\{\};for\(let (key\d*) of SETTINGS_KEPT\)parsed\[\1\]!==void 0&&\(kept\[\1\]=parsed\[\1\]\);return`\$\{JSON\.stringify\(kept,null,2\)\}\n`\}/,
    replace: "/*omb-pi-full-config*/return`${JSON.stringify(parsed,null,2)}\n`}",
  },
  {
    id: "ownPiAgentDir shares terminal Pi config",
    locate: "function ownPiAgentDir(env,instanceId,dataDir=DATA_DIR,teamCloud=engineHomes.active()){",
    marker: "/*omb-pi-share-config*/",
    // join99 -> join100 on later bundles; capture whatever suffix is current.
    find: /linked\((join\d+)\(person,"bin"\),\1\(own,"bin"\)\);let models=null;/,
    replace:
      'linked($1(person,"bin"),$1(own,"bin"));' +
      "/*omb-pi-share-config*/" +
      "for(let entry of readdirSync(person)){" +
      'if(entry==="models.json"||entry==="settings.json"||entry==="sessions"||' +
      'entry===".models.json.from"||entry===".settings.json.from"||' +
      'entry==="auth.json"||entry==="bin")continue;' +
      "linked($1(person,entry),$1(own,entry))}" +
      "let models=null;",
  },
];

function snapshotPath(file) {
  return join(SNAPSHOT, file.slice(ROOT.length + 1));
}

function snapshot(file) {
  const target = snapshotPath(file);
  if (existsSync(target)) return;
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(file, target);
}

function occurrences(haystack, needle) {
  let count = 0;
  if (needle instanceof RegExp) {
    const re = new RegExp(needle.source, needle.flags.includes("g") ? needle.flags : needle.flags + "g");
    let match;
    while ((match = re.exec(haystack)) !== null) {
      count += 1;
      if (count > SCAN_LIMIT) break;
      if (match[0] === "") re.lastIndex += 1;
    }
    return count;
  }
  let at = haystack.indexOf(needle);
  while (at !== -1) {
    count += 1;
    if (count > SCAN_LIMIT) break;
    at = haystack.indexOf(needle, at + 1);
  }
  return count;
}

function syntaxDetail(err) {
  const raw = String(err?.stderr ?? err?.message ?? err ?? "syntax error");
  return raw
    .trim()
    .split("\n")
    .filter((line) => line && !line.includes("This is a feature of the Node.js"))
    .slice(0, 5)
    .join("\n");
}

/** Parse a candidate bundle through `node --check` before it can reach dist-server. */
function checkSyntaxText(text) {
  const dir = mkdtempSync(join(tmpdir(), "omb-pi-config-"));
  const file = join(dir, "bundle.mjs");
  try {
    writeFileSync(file, text);
    execFileSync(process.execPath, ["--check", file], { stdio: "pipe" });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: syntaxDetail(err) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Parse the file as it sits on disk (same parser, real path, real extension). */
function checkSyntaxFile(file) {
  try {
    execFileSync(process.execPath, ["--check", file], { stdio: "pipe" });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: syntaxDetail(err) };
  }
}

let changed = 0;
let skipped = 0;
const problems = [];
const virtual = new Map();
const readText = (file) => (mode === "check" && virtual.has(file) ? virtual.get(file) : readFileSync(file, "utf8"));

for (const edit of EDITS) {
  let file = targetFile(edit);
  if (file && typeof file === "object") {
    problems.push(`${edit.id}: ${file.error}`);
    continue;
  }
  if (!file || !existsSync(file)) {
    problems.push(`${edit.id}: missing ${file ?? edit.locate ?? edit.id}`);
    continue;
  }
  edit.file = file;
  const text = readText(file);

  // A bundle that does not parse is an incident, not a patch state: the server
  // cannot load it, so it must never be reported as "already there".
  const current = checkSyntaxFile(edit.file);
  if (!current.ok && mode !== "revert") {
    problems.push(
      `${edit.id}: ${edit.file} đang lỗi cú pháp — không ghi gì:\n${current.error}\n` +
        "  (cài lại openmausbot, hoặc chạy --revert trước khi vá lại)",
    );
    continue;
  }

  if (mode === "revert") {
    const pristine = snapshotPath(edit.file);
    if (!existsSync(pristine)) {
      problems.push(
        `${edit.id}: không có snapshot pristine (${pristine}) — bundle đang hỏng, cài lại openmausbot`,
      );
      continue;
    }
    const restored = readFileSync(pristine);
    const checkRestored = checkSyntaxText(restored);
    if (!checkRestored.ok) {
      problems.push(`${edit.id}: snapshot pristine cũng không parse được — không khôi phục:\n${checkRestored.error}`);
      continue;
    }
    writeFileSync(edit.file, restored);
    const after = checkSyntaxFile(edit.file);
    if (!after.ok) {
      problems.push(`${edit.id}: khôi phục xong nhưng file vẫn lỗi cú pháp:\n${after.error}`);
      continue;
    }
    changed += 1;
    console.log(`reverted  ${edit.id}${current.ok ? "" : " (target was broken)"}`);
    continue;
  }

  if (text.includes(edit.marker)) {
    skipped += 1;
    console.log(`already   ${edit.id}`);
    continue;
  }
  const hits = occurrences(text, edit.find);
  if (hits !== 1) {
    problems.push(`${edit.id}: expected 1 match, found ${hits} in ${edit.file}`);
    continue;
  }
  // Function replacer: a literal "$&" or "$1" inside the injected text must
  // never be read as a substitution pattern.
  const next = text.replace(edit.find, () => edit.replace);
  const syntax = checkSyntaxText(next);
  if (!syntax.ok) {
    problems.push(`${edit.id}: bản vá sinh mã không parse được — không ghi:\n${syntax.error}`);
    continue;
  }
  if (mode === "check") {
    virtual.set(file, next);
    console.log(`would add ${edit.id}`);
    continue;
  }
  snapshot(edit.file);
  writeFileSync(edit.file, next);
  const after = checkSyntaxFile(edit.file);
  if (!after.ok) {
    copyFileSync(snapshotPath(edit.file), edit.file);
    problems.push(`${edit.id}: ghi xong nhưng không parse được → đã khôi phục bản gốc:\n${after.error}`);
    continue;
  }
  changed += 1;
  console.log(`patched   ${edit.id}`);
}

const left = EDITS.filter((edit) => {
  const file = targetFile(edit);
  const resolved = file && typeof file === "object" ? file.file : file;
  return resolved && existsSync(resolved) && !readText(resolved).includes(edit.marker);
});

console.log(
  `\n${mode}: ${changed} changed, ${skipped} already there, ${EDITS.length - changed - skipped} pending` +
    (problems.length ? `\nproblems:\n- ${problems.join("\n- ")}` : ""),
);
if (mode !== "revert" && left.length) {
  console.log(`not applied: ${left.map((edit) => edit.id).join(", ")}`);
}
if (problems.length) process.exitCode = 1;
if (mode !== "revert") {
  console.log(
    "\nlive: pi-own is no longer used — every turn runs ~/.pi/agent directly.",
  );
}
if (changed && mode === "install") {
  console.log(
    "\nRestart OpenMausBot to load the patch, then check one real turn:\n" +
      "  systemctl --user restart openmausbot\n" +
      "  journalctl --user -u openmausbot -f",
  );
}
