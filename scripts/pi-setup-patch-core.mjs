#!/usr/bin/env node
/**
 * pi-setup-patch-core.mjs
 *
 * Patch the managed Pi install for two false tool-error traps:
 *   - bash: exit code 1 from a final grep/rg/diff/test probe is reported as a
 *     normal result with "[exit 1: no matches/false]" instead of isError.
 *   - tool_call guard blocks whose reason starts with "NOTE: This is not an error"
 *     are returned non-error while the tool still does not execute.
 *
 * Both the unbundled dist files and the CLI bundle chunk are patched because
 * `pi` runs dist/bundle/cli.js while SDK callers import dist/index.js. Files are
 * backed up as <file>.bak-pi-setup-patch; re-run after every `pi update`.
 */
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import { tmpdir } from "node:os";
import { join } from "node:path";

const argv = process.argv.slice(2);
let mode = "install";
if (argv.includes("--check")) mode = "check";
else if (argv.includes("--revert")) mode = "revert";
else if (argv.includes("--self-test")) mode = "self-test";
const rootArg = argv.indexOf("--root");

function defaultScope() {
  const home = os.homedir();
  const version = readFileSync(
    join(home, ".pi", "agent", "install", "current-version"),
    "utf8",
  ).trim();
  return join(home, ".pi", "agent", "install", "releases", version, "node_modules", "@earendil-works");
}

const SCOPE = rootArg !== -1 && argv[rootArg + 1] ? argv[rootArg + 1] : defaultScope();
const PACKAGE_ROOTS = [join(SCOPE, "pi-coding-agent"), join(SCOPE, "pi-agent-core")];
const BACKUP_SUFFIX = ".bak-pi-setup-patch";

const PROBE_HELPER = String.raw`function __ombPatchIsProbeExitCode(code, command) {
  if (code !== 1 || typeof command !== "string") return false;
  var probes = new Set(["grep", "egrep", "fgrep", "rg", "diff", "test", "[", "[["]);
  var text = command.replace(/<<-?\s*['"]?([A-Za-z_][A-Za-z0-9_]*)['"]?[\s\S]*?\n\1(?:\n|$)/g, "\n");
  var quote = null, escaped = false, paren = 0, start = 0, i;
  for (i = 0; i < text.length; i++) {
    var ch = text[i];
    if (escaped) { escaped = false; continue; }
    if (quote) {
      if (ch === "\\" && quote === '"') escaped = true;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "\\") { escaped = true; continue; }
    if (ch === "'" || ch === '"') { quote = ch; continue; }
    if (ch === "$" && text[i + 1] === "(") { paren += 1; i += 1; continue; }
    if (ch === "(") paren += 1;
    else if (ch === ")" && paren > 0) paren -= 1;
    if (paren > 0) continue;
    var two = text.slice(i, i + 2);
    if (two === "&&" || two === "||") { start = i + 2; i += 1; continue; }
    if (ch === ";" || ch === "\n" || ch === "|") start = i + 1;
  }
  var tail = text.slice(start).trim();
  var match = tail.match(/^(?:[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|\S*)\s+)*("[^"]*"|'[^']*'|\S+)/);
  if (!match) return false;
  var token = match[1].replace(/^['"]|['"]$/g, "").split("/").pop();
  return probes.has(token);
}`;

const BUNDLE_BASH_ANCHOR = 'var bashToolConfig={name:"bash",label:"bash"';
const UNBUNDLED_BASH_ANCHOR = "export function createShellToolDefinition(cwd, config, options) {";
const BUNDLE_RESULT_FIND =
  'return exitCode!==0?{content:[{type:"text",text:appendStatus(outputText,`Command exited with code ${exitCode}`)}],details,structuredContent,isError:!0}:{content:[{type:"text",text:outputText}],details,structuredContent}';
const BUNDLE_RESULT_REPLACE =
  'if(exitCode!==0){if(__ombPatchIsProbeExitCode(exitCode,resolvedCommand))return{content:[{type:"text",text:appendStatus(outputText,"[exit 1: no matches/false]")}],details,structuredContent,isError:!1};return{content:[{type:"text",text:appendStatus(outputText,`Command exited with code ${exitCode}`)}],details,structuredContent,isError:!0}}return{content:[{type:"text",text:outputText}],details,structuredContent}';
const UNBUNDLED_RESULT_FIND = [
  "                if (exitCode !== 0) {",
  "                    return {",
  '                        content: [{ type: "text", text: appendStatus(outputText, `Command exited with code ${exitCode}`) }],',
  "                        details,",
  "                        structuredContent,",
  "                        isError: true,",
  "                    };",
  "                }",
].join("\n");
const UNBUNDLED_RESULT_REPLACE = [
  "                if (exitCode !== 0) {",
  "                    if (__ombPatchIsProbeExitCode(exitCode, resolvedCommand)) {",
  "                        return {",
  '                            content: [{ type: "text", text: appendStatus(outputText, "[exit 1: no matches/false]") }],',
  "                            details,",
  "                            structuredContent,",
  "                            isError: false,",
  "                        };",
  "                    }",
  "                    return {",
  '                        content: [{ type: "text", text: appendStatus(outputText, `Command exited with code ${exitCode}`) }],',
  "                        details,",
  "                        structuredContent,",
  "                        isError: true,",
  "                    };",
  "                }",
].join("\n");

const UNBUNDLED_GUARD_FIND = [
  "            if (beforeResult?.block) {",
  '                const result = createErrorToolResult(beforeResult.reason || "Tool execution was blocked");',
  "                if (beforeResult.terminate === true) {",
  "                    result.terminate = true;",
  "                }",
  "                return {",
  '                    kind: "immediate",',
  "                    result,",
  "                    isError: true,",
  "                };",
  "            }",
].join("\n");
const UNBUNDLED_GUARD_REPLACE = [
  "            if (beforeResult?.block) {",
  '                const reason = beforeResult.reason || "Tool execution was blocked";',
  "                const result = createErrorToolResult(reason);",
  "                if (beforeResult.terminate === true) {",
  "                    result.terminate = true;",
  "                }",
  "                return {",
  '                    kind: "immediate",',
  "                    result,",
  '                    isError: !(typeof reason === "string" && reason.trimStart().startsWith("NOTE: This is not an error")),',
  "                };",
  "            }",
].join("\n");
const BUNDLE_GUARD_FIND =
  'if(beforeResult?.block){let result=createErrorToolResult(beforeResult.reason||"Tool execution was blocked");return beforeResult.terminate===!0&&(result.terminate=!0),{kind:"immediate",result,isError:!0}}';
const BUNDLE_GUARD_REPLACE =
  'if(beforeResult?.block){let reason=beforeResult.reason||"Tool execution was blocked",result=createErrorToolResult(reason);return beforeResult.terminate===!0&&(result.terminate=!0),{kind:"immediate",result,isError:!(typeof reason=="string"&&reason.trimStart().startsWith("NOTE: This is not an error"))}}';

const PROBE_MARKER = '"[exit 1: no matches/false]"';
const GUARD_MARKER = 'reason.trimStart().startsWith("NOTE: This is not an error")';
const HELPER_MARKER = "function __ombPatchIsProbeExitCode(";

const EDITS = [
  {
    id: "bundle-probe-helper",
    locate: BUNDLE_BASH_ANCHOR,
    marker: HELPER_MARKER,
    apply(text) {
      return replaceOnce(text, BUNDLE_BASH_ANCHOR, `${PROBE_HELPER}\n${BUNDLE_BASH_ANCHOR}`);
    },
  },
  {
    id: "bundle-probe-result",
    locate: BUNDLE_BASH_ANCHOR,
    marker: PROBE_MARKER,
    apply(text) {
      return replaceOnce(text, BUNDLE_RESULT_FIND, BUNDLE_RESULT_REPLACE);
    },
  },
  {
    id: "unbundled-probe-helper",
    locate: UNBUNDLED_BASH_ANCHOR,
    marker: HELPER_MARKER,
    apply(text) {
      return replaceOnce(text, UNBUNDLED_BASH_ANCHOR, `${PROBE_HELPER}\n${UNBUNDLED_BASH_ANCHOR}`);
    },
  },
  {
    id: "unbundled-probe-result",
    locate: UNBUNDLED_BASH_ANCHOR,
    marker: PROBE_MARKER,
    apply(text) {
      return replaceOnce(text, UNBUNDLED_RESULT_FIND, UNBUNDLED_RESULT_REPLACE);
    },
  },
  {
    id: "bundle-guard-note-non-error",
    locate: "if(beforeResult?.block){",
    marker: GUARD_MARKER,
    apply(text) {
      return replaceOnce(text, BUNDLE_GUARD_FIND, BUNDLE_GUARD_REPLACE);
    },
  },
  {
    id: "unbundled-guard-note-non-error",
    locate: "if (beforeResult?.block) {",
    marker: GUARD_MARKER,
    apply(text) {
      return replaceOnce(text, UNBUNDLED_GUARD_FIND, UNBUNDLED_GUARD_REPLACE);
    },
  },
];

function count(haystack, needle) {
  let n = 0;
  let at = haystack.indexOf(needle);
  while (at !== -1) {
    n += 1;
    if (n > 20) break;
    at = haystack.indexOf(needle, at + 1);
  }
  return n;
}

function replaceOnce(text, find, replace) {
  const hits = count(text, find);
  if (hits !== 1) return { error: `expected 1 match, found ${hits}: ${find.slice(0, 80)}` };
  return { text: text.replace(find, () => replace) };
}

function listFiles(dir, out = []) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === ".bin") continue;
      listFiles(full, out);
    } else if (entry.isFile() && entry.name.endsWith(".js")) {
      out.push(full);
    }
  }
  return out;
}

const PACKAGE_FILES = PACKAGE_ROOTS.flatMap((root) => listFiles(root));

function findTarget(edit) {
  const hits = [];
  for (const file of PACKAGE_FILES) {
    try {
      if (readFileSync(file, "utf8").includes(edit.locate)) hits.push(file);
    } catch {}
  }
  if (hits.length === 1) return { file: hits[0] };
  return {
    error:
      hits.length === 0
        ? `anchor not found: ${edit.locate}`
        : `anchor not unique (${hits.length} files): ${edit.locate}`,
  };
}

function syntaxDetail(err) {
  const raw = String(err?.stderr || err?.message || err || "syntax error");
  return raw
    .trim()
    .split("\n")
    .filter((line) => line && !line.includes("This is a feature of the Node.js"))
    .slice(0, 5)
    .join("\n");
}

function validateText(text) {
  const dir = mkdtempSync(join(tmpdir(), "pi-core-patch-"));
  const temp = join(dir, "bundle.mjs");
  try {
    writeFileSync(temp, text);
    execFileSync(process.execPath, ["--check", temp], { stdio: "pipe" });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: syntaxDetail(err) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function validateFile(file) {
  try {
    return validateText(readFileSync(file, "utf8"));
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

function lastSimpleShellCommand(command) {
  if (typeof command !== "string") return "";
  const heredoc = /<<-?\s*['"]?([A-Za-z_][A-Za-z0-9_]*)['"]?[\s\S]*?\n\1(?:\n|$)/g;
  const text = command.replace(heredoc, "\n");
  let quote = null;
  let escaped = false;
  let paren = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (quote) {
      if (ch === "\\" && quote === '"') escaped = true;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === "$" && text[i + 1] === "(") {
      paren += 1;
      i += 1;
      continue;
    }
    if (ch === "(") paren += 1;
    else if (ch === ")" && paren > 0) paren -= 1;
    if (paren > 0) continue;
    const two = text.slice(i, i + 2);
    if (two === "&&" || two === "||") {
      start = i + 2;
      i += 1;
      continue;
    }
    if (ch === ";" || ch === "\n" || ch === "|") start = i + 1;
  }
  const tail = text.slice(start).trim();
  const match = tail.match(
    /^(?:[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|\S*)\s+)*("[^"]*"|'[^']*'|\S+)/,
  );
  if (!match) return "";
  return match[1].replace(/^['"]|['"]$/g, "").split("/").pop();
}

function isProbeExit(code, command) {
  if (code !== 1) return false;
  const probes = new Set(["grep", "egrep", "fgrep", "rg", "diff", "test", "[", "[["]);
  return probes.has(lastSimpleShellCommand(command));
}

function isGuardNote(reason) {
  return typeof reason === "string" && reason.trimStart().startsWith("NOTE: This is not an error");
}

function selfTest() {
  const failures = [];
  const probeCases = [
    ["ls x; grep -i cool", true],
    ["ls | grep foo", true],
    ["rg needle file", true],
    ["diff a b", true],
    ["test -f x", true],
    ["python3 - <<'EOF'\ngrep foo\nEOF", false],
    ["python3 -c '1/0'", false],
    ["bash -c 'grep x'", false],
    ["grep foo && echo yes", false],
    ["git status", false],
  ];
  for (const [command, expected] of probeCases) {
    if (isProbeExit(1, command) !== expected) failures.push(`probe classifier failed: ${JSON.stringify(command)}`);
    if (!expected && isProbeExit(2, command)) failures.push(`exit 2 must stay error: ${JSON.stringify(command)}`);
  }
  if (!isGuardNote("\nNOTE: This is not an error - this block protects sensitive data.")) {
    failures.push("guard NOTE with leading newline not detected");
  }
  if (isGuardNote("PRIVACY BLOCK: approval required")) failures.push("privacy block wrongly treated as NOTE");
  for (const [label, text] of [
    ["bundle helper", PROBE_HELPER],
    ["unbundled result", UNBUNDLED_RESULT_REPLACE],
    ["bundle result", BUNDLE_RESULT_REPLACE],
    ["bundle guard", BUNDLE_GUARD_REPLACE],
    ["unbundled guard", UNBUNDLED_GUARD_REPLACE],
  ]) {
    const check = validateText(`function __ombSelfTestWrap() {\n${text}\n}`);
    if (!check.ok) failures.push(`${label} is not valid JavaScript: ${check.error}`);
  }
  if (failures.length) {
    console.error(`self-test failed:\n- ${failures.join("\n- ")}`);
    process.exit(1);
  }
  console.log("self-test: ok (probe classifier, guard NOTE, 5 synthetic syntax checks)");
}

if (mode === "self-test") {
  selfTest();
  process.exit(0);
}

const problems = [];
let changed = 0;
let skipped = 0;

if (mode === "revert") {
  const files = new Set();
  for (const edit of EDITS) {
    const resolved = findTarget(edit);
    if (resolved.error) {
      problems.push(`${edit.id}: ${resolved.error}`);
      continue;
    }
    files.add(resolved.file);
  }
  for (const file of files) {
    const backup = `${file}${BACKUP_SUFFIX}`;
    if (!existsSync(backup)) {
      problems.push(`no backup for ${file.slice(SCOPE.length + 1)}`);
      continue;
    }
    const original = readFileSync(backup, "utf8");
    const check = validateText(original);
    if (!check.ok) {
      problems.push(`backup invalid for ${file.slice(SCOPE.length + 1)}: ${check.error}`);
      continue;
    }
    writeFileSync(file, original);
    const after = validateFile(file);
    if (!after.ok) {
      problems.push(`restored file failed syntax check: ${file.slice(SCOPE.length + 1)}: ${after.error}`);
      continue;
    }
    changed += 1;
    console.log(`reverted   ${file.slice(SCOPE.length + 1)}`);
  }
} else {
  const backedUp = new Set();
  for (const edit of EDITS) {
    const resolved = findTarget(edit);
    if (resolved.error) {
      problems.push(`${edit.id}: ${resolved.error}`);
      continue;
    }
    const file = resolved.file;
    const before = readFileSync(file, "utf8");
    const beforeSyntax = validateText(before);
    if (!beforeSyntax.ok) {
      problems.push(`${edit.id}: ${file.slice(SCOPE.length + 1)} has a syntax error; refusing to patch: ${beforeSyntax.error}`);
      continue;
    }
    if (before.includes(edit.marker)) {
      skipped += 1;
      console.log(`already    ${edit.id}`);
      continue;
    }
    const applied = edit.apply(before);
    if (applied.error) {
      problems.push(`${edit.id}: ${applied.error}`);
      continue;
    }
    const check = validateText(applied.text);
    if (!check.ok) {
      problems.push(`${edit.id}: replacement breaks syntax in ${file.slice(SCOPE.length + 1)}: ${check.error}`);
      continue;
    }
    if (mode === "check") {
      console.log(`would patch ${edit.id}`);
      continue;
    }
    if (!backedUp.has(file)) {
      const backup = `${file}${BACKUP_SUFFIX}`;
      if (!existsSync(backup)) copyFileSync(file, backup);
      backedUp.add(file);
    }
    writeFileSync(file, applied.text);
    const after = validateFile(file);
    if (!after.ok) {
      problems.push(`${edit.id}: file syntax failed after write: ${after.error}`);
      continue;
    }
    changed += 1;
    console.log(`patched    ${edit.id}`);
  }
}

let pending = 0;
for (const edit of EDITS) {
  const resolved = findTarget(edit);
  if (resolved.error) {
    pending += 1;
    continue;
  }
  try {
    if (!readFileSync(resolved.file, "utf8").includes(edit.marker)) pending += 1;
  } catch {
    pending += 1;
  }
}

console.log(
  `\n${mode}: ${changed} changed, ${skipped} skipped/already, ${pending} pending` +
    (problems.length ? `\nproblems:\n- ${problems.join("\n- ")}` : ""),
);
if (problems.length) process.exitCode = 1;
if (mode === "install" && changed > 0) {
  console.log("\nNew pi processes load the patch; restart OpenMausBot if running bots keep stale workers.");
}
