#!/usr/bin/env node
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const HOME = homedir();
const AGENT_DIR = join(HOME, ".pi", "agent");
const NPM_ROOT = join(AGENT_DIR, "npm", "node_modules");
const PROFILE_FILE = join(HOME, ".openmausbot-server", "pi-bot-profile.json");
const args = process.argv.slice(2);
const mode = args.includes("--off") ? "off" : args.includes("--check") ? "check" : "on";

const ALLOWLIST = [
  "pi-mcp-adapter",
  "@juicesharp/rpiv-ask-user-question",
  "pi-memory",
  "pi-worktree",
  "auto-permission-system",
  "pi-decision-router",
  "pi-model-fallback",
  "@99percentpeople/pi-todo",
  "pi-subagents",
  "pi-web-access",
  "pi-smart-fetch",
  "pi-advisor-flow",
  "pi-multix",
  "pi-goal-x",
  "pi-background-tasks",
  "pi-simplify",
  "@pinet/model-aware-compaction",
  "@juicesharp/rpiv-btw",
  "pi-impeccable",
  "pi-lens",
];

function pkgName(spec) {
  let s = (typeof spec === "string" ? spec : spec.source).replace(/^npm:/, "");
  const at = s.lastIndexOf("@");
  if (at > 0) s = s.slice(0, at);
  return s;
}

function extensionFiles(name) {
  const dir = join(NPM_ROOT, name);
  if (!existsSync(dir)) return [];
  let list;
  try {
    list = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).pi?.extensions ?? [];
  } catch {
    return [];
  }
  return list.map((entry) => {
    const full = resolve(dir, entry);
    if (!existsSync(full)) return null;
    if (statSync(full).isDirectory()) {
      return ["index.ts", "index.js"].map((f) => join(full, f)).find((f) => existsSync(f))
        ?? readdirSync(full).map((f) => join(full, f)).find((f) => f.endsWith(".ts") || f.endsWith(".js"))
        ?? null;
    }
    return full;
  }).filter(Boolean);
}

function loadProfile() {
  try {
    return JSON.parse(readFileSync(PROFILE_FILE, "utf8"));
  } catch {
    return { enabled: false, extensions: [] };
  }
}

if (mode === "check") {
  const p = loadProfile();
  console.log(`profile ${p.enabled ? "enabled" : "disabled"} · ${p.extensions.length} extension files · ${PROFILE_FILE}`);
  process.exit(0);
}

const settings = JSON.parse(readFileSync(join(AGENT_DIR, "settings.json"), "utf8"));
const installed = new Set(settings.packages.map(pkgName));
const extensions = [];
const missing = [];
for (const name of ALLOWLIST) {
  if (!installed.has(name)) {
    missing.push(name);
    continue;
  }
  const files = extensionFiles(name);
  if (!files.length) missing.push(name + " (no extension files)");
  extensions.push(...files);
}

if (missing.length) {
  console.error("allowlist chưa đầy đủ: " + missing.join(", "));
  process.exit(1);
}

const profile = mode === "off"
  ? { enabled: false, extensions }
  : { enabled: true, extensions };
writeFileSync(PROFILE_FILE, JSON.stringify(profile, null, 2) + "\n", { mode: 0o600 });
console.log(`profile ${profile.enabled ? "enabled" : "disabled"} · ${ALLOWLIST.length} packages · ${extensions.length} extension files · ${PROFILE_FILE}`);
