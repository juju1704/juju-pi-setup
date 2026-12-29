#!/usr/bin/env node
/**
 * patch-openmausbot-pi-skills.mjs
 *
 * Teach OpenMausBot (MausBot) to read skills from the Pi coding agent the way it
 * already reads them from Claude Code:
 *
 *   1. ~/.pi/agent/skills (+ ~/.agents/skills + skills shipped inside pi packages
 *      installed under ~/.pi/agent/npm) become this computer's pi skill source, so
 *      they show up in Bot Settings > Skills and can be switched on per bot.
 *   2. A pi bot's own assigned skills are linked into <workspace>/.pi/skills, which
 *      is where pi looks for project skills, so pi and MausBot see the same set.
 *   3. Project .pi/skills folders are scanned as project skills (like .claude/skills).
 *
 * The npm package ships compiled bundles, so this rewrites those bundles in place
 * and keeps a pristine copy for --revert. Re-run after every `npm i -g openmausbot`.
 *
 * Guard: every candidate file is parsed with `node --check` BEFORE it is written,
 * and a target that already fails to parse is reported as broken with a non-zero
 * exit instead of being called "already" — a broken bundle means the service
 * cannot start, not that the patch is in place. Text that lands inside a bundle
 * template literal goes through escapeTemplateLiteral() first.
 *
 * Usage:
 *   node patch-openmausbot-pi-skills.mjs            # same as --install
 *   node patch-openmausbot-pi-skills.mjs --check     # report, change nothing
 *   node patch-openmausbot-pi-skills.mjs --install   # apply (idempotent)
 *   node patch-openmausbot-pi-skills.mjs --revert    # restore the last snapshot
 *   node patch-openmausbot-pi-skills.mjs --root /path/to/openmausbot [--install]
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

const MARK = "piAgent";
const args = process.argv.slice(2);
const mode = args.includes("--check")
  ? "check"
  : args.includes("--revert")
    ? "revert"
    : "install";
const rootArg = args.indexOf("--root");
const SCAN_LIMIT = 400; // files scanned per rewritten file, for duplicate detection only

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
const CLIENT = join(ROOT, "dist", "assets");
let PACKAGE_VERSION = "unknown";
try {
  PACKAGE_VERSION = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version || "unknown";
} catch {}
const SNAPSHOT = join(
  process.env.HOME ?? ".",
  ".openmausbot-server",
  "patches",
  "pi-skills",
  "pristine",
  PACKAGE_VERSION,
);

/**
 * Bundle chunk filenames carry content hashes and change on every OpenMausBot
 * release. Edits therefore locate their file by an anchor that stays stable
 * across releases, never by chunk name.
 */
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

// The project-skill guidance sentence sits INSIDE a template literal in the
// bundle (`more:count=>`…`). Anything written there must be escaped as template
// literal text: a bare backtick, `${` or backslash would end the string early
// and leave dist-server unable to load (SyntaxError on restart). Every other
// edit below lands in plain code, so those replacements must NOT be escaped.
const PROJECT_SKILL_GUIDANCE = "look in the project's agents/skills, .agents/skills, .claude/skills and .pi/skills folders.";
const PROJECT_SKILL_GUIDANCE_BEFORE = "look in the project's agents/skills, .agents/skills and .claude/skills folders.";

function escapeTemplateLiteral(text) {
  return text.replace(/\\/g, "\\\\").replace(/`/g, "\\`").replace(/\$\{/g, "\\$\{");
}

/** find must appear exactly once in the file, and must not be applied already. */
const EDITS = [
  // --- 1. engine-native skill folders for the piAgent driver -----------------
  {
    id: "nativeSkillFolders: pi",
    locate: "function codexSkillRoots(home,codexHome2){",
    marker: 'engine.driverKind==="piAgent"){let piDir=',
    find: 'return engine.driverKind==="antigravityAgent"?[join15(home,".agents","skills")]',
    replace:
      'function piPersonAgentDir(candidate,home){if(!candidate)return join15(home,".pi","agent");' +
      'return candidate.indexOf("providers")!==-1&&candidate.indexOf("pi-own")!==-1?join15(home,".pi","agent"):candidate}' +
      'function piSkillRoots(piHome,home){' +
      'let roots=[join15(piHome,"skills"),join15(home,".agents","skills")],packages=join15(piHome,"npm","node_modules"),add=dir=>{try{statSync3(dir).isDirectory()&&roots.push(dir)}catch{}};' +
      'try{for(let entry of readdirSync2(packages)){if(entry.startsWith("@")){try{for(let inner of readdirSync2(join15(packages,entry)))add(join15(packages,entry,inner,"skills"))}catch{}}else add(join15(packages,entry,"skills"))}}catch{}' +
      'return roots}' +
      'if(engine.driverKind==="piAgent"){let piDir=piPersonAgentDir(absolute(env.PI_CODING_AGENT_DIR),home);return piSkillRoots(piDir,home)}' +
      'return engine.driverKind==="antigravityAgent"?[join15(home,".agents","skills")]',
  },

  // --- 1a. ompAgent reads the same skill source as pi ------------------------
  // omp's own ~/.omp/agent/skills is a symlink to the pi skill farm, so the two
  // engines resolve the exact same set (skills + agents + custom + npm packages).
  {
    id: "nativeSkillFolders: omp",
    locate: "function codexSkillRoots(home,codexHome2){",
    marker: 'driverKind==="ompAgent"){let ompPiDir=',
    find: 'return piSkillRoots(piDir,home)}return engine.driverKind==="antigravityAgent"',
    replace:
      'return piSkillRoots(piDir,home)}' +
      'if(engine.driverKind==="ompAgent"){let ompPiDir=piPersonAgentDir(absolute(env.PI_CODING_AGENT_DIR),home);return piSkillRoots(ompPiDir,home)}' +
      'return engine.driverKind==="antigravityAgent"',
  },

  // --- 1b. the skill folders pi itself is configured to read -----------------
  // pi's settings.json "skills" array holds extra skill folders (juju-agent-skills,
  // argos/skills, juju-daily/skills, juju-chef/skills ...). pi loads them, so MausBot
  // must load them from the same place instead of only ~/.pi/agent/skills.
  {
    id: "pi configured skill dirs",
    locate: "function codexSkillRoots(home,codexHome2){",
    marker: "piCustomSkillDirs=(()=>",
    find: 'add=dir=>{try{statSync3(dir).isDirectory()&&roots.push(dir)}catch{}};try{for(let entry of readdirSync2(packages))',
    replace:
      'add=dir=>{try{statSync3(dir).isDirectory()&&roots.push(dir)}catch{}},' +
      'piCustomSkillDirs=(()=>{let out=[];try{let raw=JSON.parse(readFileSync10(join15(piHome,"settings.json"),"utf8")),' +
      'list=raw&&raw.skills,dirs=Array.isArray(list)?list:list&&Array.isArray(list.paths)?list.paths:' +
      'list&&Array.isArray(list.directories)?list.directories:[];for(let d of dirs)typeof d==="string"&&d.trim()&&' +
      'out.push(isAbsolute4(d)?d:join15(piHome,d))}catch{}return out})();piCustomSkillDirs.forEach(add);' +
      'try{for(let entry of readdirSync2(packages))',
  },

  // --- 2. the "bring things in from your AI apps" source list ----------------
  {
    id: "setupPaths: pi vars",
    locate: "function setupPaths(machine){",
    marker: 'piAgentLabel=piAgentDir===',
    find: 'openclawLabel=openclawHome===join21(home,".openclaw")?"~/.openclaw":"$OPENCLAW_STATE_DIR";return{codexHome:codexHome2,hermesHome,openclawHome,skills:[',
    replace:
      'openclawLabel=openclawHome===join21(home,".openclaw")?"~/.openclaw":"$OPENCLAW_STATE_DIR",' +
      'piAgentDir=(candidate=>!candidate||candidate.indexOf("providers")!==-1&&candidate.indexOf("pi-own")!==-1?join21(home,".pi","agent"):candidate)(absolute(env.PI_CODING_AGENT_DIR)),' +
      'piAgentLabel=piAgentDir===join21(home,".pi","agent")?"~/.pi/agent/skills":"$PI_CODING_AGENT_DIR/skills";' +
      "return{codexHome:codexHome2,hermesHome,openclawHome,piAgentDir,skills:[",
  },
  {
    id: "setupPaths: pi skill source",
    locate: "function setupPaths(machine){",
    marker: '{source:"piAgent",root:',
    find: ',{source:"openclaw",root:join21(openclawHome,"workspace","skills"),label:`${openclawLabel}/workspace/skills`,nested:!0}]',
    replace:
      ',{source:"openclaw",root:join21(openclawHome,"workspace","skills"),label:`${openclawLabel}/workspace/skills`,nested:!0},' +
      '{source:"piAgent",root:join21(piAgentDir,"skills"),label:piAgentLabel}]',
  },
  {
    id: "imported-skill schema: pi source",
    locate: '),root:external_exports.string().max(4096)',
    marker: '"codex","piAgent"])',
    find: 'source:external_exports.enum(["claudeCode","codex"])',
    replace: 'source:external_exports.enum(["claudeCode","codex","piAgent"])',
  },

  // --- 3. where links to a bot's own skills are written ----------------------
  {
    id: "imported skill link dirs",
    locate: "function codexSkillRoots(home,codexHome2){",
    marker: '".grok/skills",".pi/skills"',
    find: 'var NATIVE_SKILL_DIRS=[".claude/skills",".agents/skills",".grok/skills"];',
    replace: 'var NATIVE_SKILL_DIRS=[".claude/skills",".agents/skills",".grok/skills",".pi/skills"];',
  },
  {
    id: "imported skill link dirs: omp",
    locate: "function codexSkillRoots(home,codexHome2){",
    marker: '".grok/skills",".pi/skills",".omp/skills"]',
    find: '[".claude/skills",".agents/skills",".grok/skills",".pi/skills"]',
    replace: '[".claude/skills",".agents/skills",".grok/skills",".pi/skills",".omp/skills"]',
  },
  {
    id: "owned skill link dirs",
    locate: "function removeNativeLinksForUnsafeSkillsRoot",
    marker: '".grok/skills",".pi/skills"',
    find: 'var NATIVE_SKILL_DIRS=[".claude/skills",".agents/skills",".grok/skills"];',
    replace: 'var NATIVE_SKILL_DIRS=[".claude/skills",".agents/skills",".grok/skills",".pi/skills"];',
  },
  {
    id: "owned skill link dirs: omp",
    locate: "function removeNativeLinksForUnsafeSkillsRoot",
    marker: '".grok/skills",".pi/skills",".omp/skills"]',
    find: '[".claude/skills",".agents/skills",".grok/skills",".pi/skills"]',
    replace: '[".claude/skills",".agents/skills",".grok/skills",".pi/skills",".omp/skills"]',
  },

  // --- 4. project-level skills ----------------------------------------------
  {
    id: "project skill dir for pi",
    locate: "var ENGINE_PROJECT_DIRS=",
    marker: 'piAgent:".pi/skills"',
    find: 'var ENGINE_PROJECT_DIRS={claudeAgent:".claude/skills",codex:".agents/skills"};',
    replace: 'var ENGINE_PROJECT_DIRS={claudeAgent:".claude/skills",codex:".agents/skills",piAgent:".pi/skills"};',
  },
  {
    id: "project skill dir for omp",
    locate: "var ENGINE_PROJECT_DIRS=",
    marker: 'ompAgent:".omp/skills"};',
    find: 'piAgent:".pi/skills"};',
    replace: 'piAgent:".pi/skills",ompAgent:".omp/skills"};',
  },
  {
    id: "shared project skill dirs",
    locate: "var ENGINE_PROJECT_DIRS=",
    marker: 'var PROJECT_SKILL_DIRS=[".agents/skills","agents/skills",".claude/skills",".pi/skills"',
    find: 'var PROJECT_SKILL_DIRS=[".agents/skills","agents/skills",".claude/skills"];',
    replace: 'var PROJECT_SKILL_DIRS=[".agents/skills","agents/skills",".claude/skills",".pi/skills"];',
  },
  {
    id: "shared project skill dirs: omp",
    locate: "var ENGINE_PROJECT_DIRS=",
    marker: '"agents/skills",".claude/skills",".pi/skills",".omp/skills"]',
    find: 'var PROJECT_SKILL_DIRS=[".agents/skills","agents/skills",".claude/skills",".pi/skills"];',
    replace: 'var PROJECT_SKILL_DIRS=[".agents/skills","agents/skills",".claude/skills",".pi/skills",".omp/skills"];',
  },
  {
    id: "project skill guidance text",
    locate: "var ENGINE_PROJECT_DIRS=",
    marker: ".agents/skills, .claude/skills",
    find: PROJECT_SKILL_GUIDANCE_BEFORE,
    replace: escapeTemplateLiteral(PROJECT_SKILL_GUIDANCE),
  },
  {
    id: "project skill guidance text: omp",
    locate: "var ENGINE_PROJECT_DIRS=",
    marker: ".omp/skills folders",
    find: "agents/skills, .agents/skills, .claude/skills and .pi/skills folders.",
    replace: escapeTemplateLiteral("agents/skills, .agents/skills, .claude/skills, .pi/skills and .omp/skills folders."),
  },
];

/** Labels for the setup wizard's "from {sources}" line, one per locale bundle. */
function localeEdits() {
  if (!existsSync(CLIENT)) return [];
  const files = readdirSync(CLIENT).filter((name) => name.endsWith(".js"));
  const edits = [];
  for (const name of files) {
    const file = join(CLIENT, name);
    let text;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    if (!text.includes('onboarding.import.source.openclaw":"OpenClaw"')) continue;
    edits.push({
      id: `locale label (${name})`,
      file,
      marker: 'onboarding.import.source.piAgent":"Pi agent"',
      find: 'onboarding.import.source.openclaw":"OpenClaw"',
      replace: 'onboarding.import.source.openclaw":"OpenClaw","onboarding.import.source.piAgent":"Pi agent"',
    });
  }
  return edits;
}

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
  let at = haystack.indexOf(needle);
  while (at !== -1) {
    count += 1;
    if (count > SCAN_LIMIT) break;
    at = haystack.indexOf(needle, at + 1);
  }
  return count;
}

const all = [...EDITS, ...localeEdits()];

function syntaxDetail(err) {
  const raw = String(err?.stderr ?? err?.message ?? err ?? "syntax error");
  return raw
    .trim()
    .split("\n")
    .filter((line) => line && !line.includes("This is a feature of the Node.js"))
    .slice(0, 5)
    .join("\n");
}

/** Parse a candidate bundle/locale chunk before it can reach the package. */
function checkSyntaxText(text) {
  const dir = mkdtempSync(join(tmpdir(), "omb-pi-skills-"));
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

/** Parse a file as it sits on disk (same parser, real path, real extension). */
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
// --check applies edits in memory so chained edits (1 then 1b) see the same
// text they will see during --install, without touching any file.
const virtual = new Map();
const readText = (file) => (mode === "check" && virtual.has(file) ? virtual.get(file) : readFileSync(file, "utf8"));

for (const edit of all) {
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
        `${edit.id}: không có snapshot pristine (${pristine}) — file đang hỏng, cài lại openmausbot`,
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
  // Function replacer: escaped text may still contain "$$" or "$&", which a
  // string replacer would rewrite instead of inserting literally.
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

const left = all.filter((edit) => {
  const file = targetFile(edit);
  const resolved = file && typeof file === "object" ? file.file : file;
  return resolved && existsSync(resolved) && !readText(resolved).includes(edit.marker);
});

console.log(
  `\n${mode}: ${changed} changed, ${skipped} already there, ${all.length - changed - skipped} pending` +
    (problems.length ? `\nproblems:\n- ${problems.join("\n- ")}` : ""),
);
if (mode !== "revert" && left.length) {
  console.log(`not applied: ${left.map((edit) => edit.id).join(", ")}`);
}
if (problems.length) process.exitCode = 1;
if (changed && mode === "install") {
  console.log("\nRestart OpenMausBot to load the patch:\n  systemctl --user restart openmausbot");
}
