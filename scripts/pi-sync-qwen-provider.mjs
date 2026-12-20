#!/usr/bin/env node
/**
 * pi-sync-qwen-provider.mjs
 *
 * Declare the qwen-token-plan-individual provider in ~/.pi/agent/models.json.
 *
 * The provider was only ever known to pi through models-store.json (the fetched
 * catalog cache), so model-fallback rules and advisor.json pointed at a provider
 * that models.json never declared. When the cache is pruned, every fallback hop
 * into it dies with "model not found" and the turn fails. This script copies the
 * provider block (baseUrl, api, compat, curated model list) out of the cache into
 * models.json so the provider is declared explicitly.
 *
 * Credentials are NOT written: pi resolves them from auth.json for the provider
 * name, so the machine must already be signed in (`pi auth login
 * qwen-token-plan-individual`). Pass --api-key-env NAME to hardcode an env var
 * reference instead.
 *
 * Usage:
 *   node scripts/pi-sync-qwen-provider.mjs --check
 *   node scripts/pi-sync-qwen-provider.mjs --out ~/.pi/agent/models.json
 *   node scripts/pi-sync-qwen-provider.mjs --out config/models.json   # mirror
 *   node scripts/pi-sync-qwen-provider.mjs --models deepseek-v4.1-flash,qwen4-max
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const PROVIDER = "qwen-token-plan-individual";
const DEFAULT_MODELS = [
  "deepseek-v4.1-flash",
  "deepseek-v4.1-flash-1017",
  "deepseek-v4-pro",
  "qwen4-max",
];

const argv = process.argv.slice(2);
const opt = (name, fallback) => {
  const at = argv.indexOf(name);
  return at === -1 ? fallback : argv[at + 1];
};
const check = argv.includes("--check");
const home = process.env.HOME ?? ".";
const storePath = opt("--store", join(home, ".pi", "agent", "models-store.json"));
const outPath = opt("--out", join(home, ".pi", "agent", "models.json"));
const wanted = (opt("--models", "") || DEFAULT_MODELS.join(",")).split(",").map((id) => id.trim()).filter(Boolean);
const apiKeyEnv = opt("--api-key-env", "");

if (!existsSync(storePath)) {
  console.error(`missing catalog cache: ${storePath}`);
  process.exit(1);
}
const store = JSON.parse(readFileSync(storePath, "utf8"));
const cached = store?.[PROVIDER]?.models;
if (!Array.isArray(cached) || cached.length === 0) {
  console.error(`${PROVIDER} is not in ${storePath}; refresh the pi catalog first`);
  process.exit(1);
}

const wantedSet = new Set(wanted);
const picked = cached.filter((model) => wantedSet.has(model.id));
const missing = wanted.filter((id) => !picked.some((model) => model.id === id));
if (missing.length) {
  console.error(`not in the cache: ${missing.join(", ")}`);
  process.exit(1);
}

/** Provider-level fields come from the first picked model; identical across the catalog. */
const [first] = picked;
const models = picked.map((model) => {
  const row = { id: model.id, name: model.name ?? model.id };
  for (const key of ["reasoning", "input", "cost", "contextWindow", "maxTokens"]) {
    if (model[key] !== undefined) row[key] = model[key];
  }
  if (model.compat !== undefined) row.compat = model.compat;
  return row;
});
const block = {
  name: PROVIDER,
  baseUrl: first.baseUrl,
  api: first.api ?? "openai-completions",
};
if (apiKeyEnv) block.apiKey = `$${apiKeyEnv}`;
block.models = models;

let root = { $schema: "https://pi.dev/schemas/models.schema.json", providers: {} };
if (existsSync(outPath)) {
  const parsed = JSON.parse(readFileSync(outPath, "utf8"));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    console.error(`${outPath} is not a models object`);
    process.exit(1);
  }
  root = parsed;
  root.providers = root.providers && typeof root.providers === "object" ? root.providers : {};
}

const before = JSON.stringify(root.providers[PROVIDER] ?? null);
root.providers[PROVIDER] = block;
const after = JSON.stringify(block);

if (before === after) {
  console.log(`already  ${PROVIDER}: ${models.length} model(s) in ${outPath}`);
  process.exit(0);
}
if (check) {
  console.log(`would set ${PROVIDER} in ${outPath}: ${models.map((model) => model.id).join(", ")}`);
  console.log(`          baseUrl ${block.baseUrl}, api ${block.api}`);
  process.exit(0);
}
writeFileSync(outPath, `${JSON.stringify(root, null, 2)}\n`, { mode: 0o600 });
console.log(`wrote    ${PROVIDER}: ${models.length} model(s) into ${outPath}`);
console.log(`         credentials: ${apiKeyEnv ? `$${apiKeyEnv}` : "auth.json for this provider"}`);
