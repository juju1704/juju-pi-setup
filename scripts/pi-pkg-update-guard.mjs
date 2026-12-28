#!/usr/bin/env node
/**
 * pi-pkg-update-guard.mjs
 *
 * Installs the `pi` launcher from config/bin/pi into <agentDir>/bin/pi. The
 * launcher wraps `pi update|install|remove|uninstall` with an exclusive flock
 * on <agentDir>/.pkg-update.lock and sends "pi đang cập nhật gói, đợi tí" to
 * MausBot bots that are currently working; every other pi invocation takes a
 * shared lock (waiting for an update to finish) and keeps it for a short startup
 * window so extension loading never races an npm rewrite.
 *
 * Usage:
 *   node scripts/pi-pkg-update-guard.mjs --check
 *   node scripts/pi-pkg-update-guard.mjs --install
 *   node scripts/pi-pkg-update-guard.mjs --revert
 *   node scripts/pi-pkg-update-guard.mjs --self-test
 *   ... --agent-dir DIR
 *
 * The installed launcher is backed up once to <agentDir>/bin/pi.pre-pkg-guard.
 * Exit 0 ok, 1 check failed / mismatch, 2 usage or environment error.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const SOURCE = path.join(ROOT, "config", "bin", "pi");
const MARKER = "juju-pi-setup pkg-update-guard";

const argv = process.argv.slice(2);
const has = (flag) => argv.includes(flag);
const argValue = (flag) => {
	const i = argv.indexOf(flag);
	return i !== -1 && argv[i + 1] ? argv[i + 1] : undefined;
};
const modes = ["--check", "--install", "--revert", "--self-test"].filter(has);
if (has("-h") || has("--help")) {
	console.log(`Dùng: pi-pkg-update-guard.mjs [--check|--install|--revert|--self-test] [--agent-dir DIR]`);
	process.exit(0);
}
if (modes.length > 1) {
	console.error(`✗ chọn đúng một chế độ: ${modes.join(", ")}`);
	process.exit(2);
}
const unknown = argv.filter(
	(arg, i) => !["--check", "--install", "--revert", "--self-test", "--agent-dir"].includes(arg) && argv[i - 1] !== "--agent-dir",
);
if (unknown.length > 0) {
	console.error(`✗ tham số không hợp lệ: ${unknown.join(" ")}`);
	process.exit(2);
}
const mode = modes[0] ?? "--check";
const AGENT_DIR = path.resolve(
	argValue("--agent-dir") || process.env.PI_CODING_AGENT_DIR || path.join(os.homedir(), ".pi", "agent"),
);

const say = (line = "") => console.log(line);
const fail = (line) => {
	console.error(`✗ ${line}`);
	process.exit(2);
};

function validateSyntax(file) {
	const res = spawnSync("sh", ["-n", file], { encoding: "utf8" });
	if (res.status !== 0) fail(`sh -n thất bại cho ${file}: ${res.stderr?.trim() || res.error?.message}`);
}

function atomicWrite(file, content, modeBits = 0o755) {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	const tmp = `${file}.tmp-${process.pid}`;
	fs.writeFileSync(tmp, content, { mode: modeBits });
	fs.chmodSync(tmp, modeBits);
	validateSyntax(tmp);
	fs.renameSync(tmp, file);
	fs.chmodSync(file, modeBits);
}

function sourceContent() {
	if (!fs.existsSync(SOURCE)) fail(`không thấy ${SOURCE}`);
	const content = fs.readFileSync(SOURCE, "utf8");
	if (!content.includes(MARKER)) fail(`${SOURCE} thiếu marker guard ("${MARKER}")`);
	return content;
}

if (mode === "--check") {
	const live = path.join(AGENT_DIR, "bin", "pi");
	const backup = path.join(AGENT_DIR, "bin", "pi.pre-pkg-guard");
	const expected = sourceContent();
	if (!fs.existsSync(live)) {
		say(`✗ chưa có launcher: ${live}`);
		process.exit(1);
	}
	const current = fs.readFileSync(live, "utf8");
	validateSyntax(live);
	if (!current.includes(MARKER)) {
		say(`✗ ${live} chưa có pkg-update-guard — chạy --install (backup: ${backup})`);
		process.exit(1);
	}
	if (current !== expected) {
		say(`✗ ${live} khác bản trong repo (config/bin/pi) — chạy --install`);
		process.exit(1);
	}
	say(`✓ ${live} khớp config/bin/pi (pkg-update-guard)`);
	process.exit(0);
}

if (mode === "--install") {
	const live = path.join(AGENT_DIR, "bin", "pi");
	const backup = path.join(AGENT_DIR, "bin", "pi.pre-pkg-guard");
	const expected = sourceContent();
	if (!fs.existsSync(live)) fail(`không thấy launcher hiện tại: ${live}`);
	const current = fs.readFileSync(live, "utf8");
	if (!current.includes(MARKER) && (!fs.existsSync(backup) || fs.readFileSync(backup, "utf8") !== current)) {
		fs.mkdirSync(path.dirname(backup), { recursive: true });
		fs.writeFileSync(backup, current, { mode: 0o755 });
		fs.chmodSync(backup, 0o755);
		say(`+ backup launcher gốc → ${backup}`);
	}
	atomicWrite(live, expected, 0o755);
	if (fs.readFileSync(live, "utf8") !== expected) {
		fail(`ghi ${live} không bền (sandbox chặn? chạy lại script từ terminal người dùng)`);
	}
	say(`✓ đã cài pkg-update-guard vào ${live}`);
	say(`  chạy kiểm tra: node ${path.relative(process.cwd(), fileURLToPath(import.meta.url))} --check`);
	process.exit(0);
}

if (mode === "--revert") {
	const live = path.join(AGENT_DIR, "bin", "pi");
	const backup = path.join(AGENT_DIR, "bin", "pi.pre-pkg-guard");
	if (!fs.existsSync(backup)) fail(`không có backup để revert: ${backup}`);
	const content = fs.readFileSync(backup, "utf8");
	if (content.includes(MARKER)) fail(`backup ${backup} lại chính là bản có guard — không revert`);
	atomicWrite(live, content, 0o755);
	say(`✓ đã trả ${live} về bản gốc từ ${backup}`);
	process.exit(0);
}

if (mode === "--self-test") {
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pi-pkg-guard-"));
	try {
		const agent = path.join(tmp, "agent");
		const binDir = path.join(agent, "bin");
		const releaseBin = path.join(agent, "install", "releases", "9.9.9", "node_modules", ".bin", "pi");
		const stubDir = path.join(tmp, "stub");
		const launcher = path.join(binDir, "pi");
		const fakePiLog = path.join(tmp, "fake-pi.log");
		const sendLog = path.join(tmp, "send.log");
		fs.mkdirSync(binDir, { recursive: true });
		fs.mkdirSync(path.dirname(releaseBin), { recursive: true });
		fs.mkdirSync(stubDir, { recursive: true });
		fs.writeFileSync(path.join(agent, "install", "current-version"), "9.9.9\n");
		fs.writeFileSync(launcher, sourceContent(), { mode: 0o755 });
		fs.chmodSync(launcher, 0o755);
		fs.writeFileSync(
			releaseBin,
			`#!/bin/sh\nprintf '%s\\n' "$*" >> "$FAKE_PI_LOG"\nsleep "\${FAKE_SLEEP:-0}"\nprintf 'FAKE_PI_DONE:%s\\n' "$*"\n`,
			{ mode: 0o755 },
		);
		fs.chmodSync(releaseBin, 0o755);
		fs.writeFileSync(
			path.join(stubDir, "openmausbot"),
			`#!/bin/sh
if [ "$1" = "status" ] && [ "$2" = "--json" ]; then
  printf '%s\\n' '{"bots":[{"id":"bot-working","state":"working","working":1},{"id":"bot-idle","state":"idle","working":0}]}'
  exit 0
fi
if [ "$1" = "send" ]; then
  printf '%s\\t%s\\n' "$2" "$3" >> "$STUB_SEND_LOG"
  exit 0
fi
exit 0
`,
			{ mode: 0o755 },
		);
		fs.chmodSync(path.join(stubDir, "openmausbot"), 0o755);

		const env = {
			...process.env,
			PATH: `${stubDir}:${process.env.PATH ?? ""}`,
			PI_PKG_LOCK_HOLD: "0",
			PI_PKG_NOTIFY: "1",
			FAKE_PI_LOG: fakePiLog,
			STUB_SEND_LOG: sendLog,
			FAKE_SLEEP: "0",
		};
		const run = (args, extra = {}) =>
			execFileSync(launcher, args, { encoding: "utf8", env: { ...env, ...extra } });
		const readLines = (file) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim().split("\n").filter(Boolean) : []);
		const assert = (cond, message) => {
			if (!cond) throw new Error(`self-test: ${message}`);
		};

		run(["--version"]);
		assert(readLines(fakePiLog).some((line) => line === "--version"), "normal invocation không gọi pi gốc");

		fs.rmSync(sendLog, { force: true });
		run(["update", "pi-farm"]);
		assert(readLines(fakePiLog).some((line) => line === "update pi-farm"), "subcommand update không tới pi gốc");
		const sends = readLines(sendLog);
		assert(sends.length === 1, `cần 1 notification, got ${sends.length}`);
		assert(sends[0].startsWith("bot-working\t"), `notification phải tới bot-working: ${sends[0]}`);
		assert(sends[0].includes("đang cập nhật"), "notification thiếu nội dung đang cập nhật");
		assert(!sends[0].includes("bot-idle"), "không được báo bot idle");

		const spawnTracked = (command, args, options) => {
			const child = spawn(command, args, options);
			const exited = new Promise((resolve) => child.once("exit", () => resolve()));
			return { child, exited };
		};

		const lock = path.join(agent, ".pkg-update.lock");
		const holder = spawnTracked("flock", ["-x", lock, "sleep", "1.2"], { stdio: "ignore" });
		await new Promise((r) => setTimeout(r, 200));
		const started = Date.now();
		run(["--version"], { PI_PKG_LOCK_WAIT: "5" });
		const waited = Date.now() - started;
		await holder.exited;
		assert(waited >= 700, `turn phải chờ exclusive lock, waited=${waited}ms`);

		const updateChild = spawnTracked(launcher, ["update"], { env: { ...env, FAKE_SLEEP: "1.5" }, stdio: "ignore" });
		await new Promise((r) => setTimeout(r, 250));
		const start2 = Date.now();
		run(["--version"], { PI_PKG_LOCK_WAIT: "5" });
		const waited2 = Date.now() - start2;
		await updateChild.exited;
		assert(waited2 >= 700, `turn phải chờ update xong, waited=${waited2}ms`);

		const updateSlow = spawnTracked(launcher, ["update"], { env: { ...env, FAKE_SLEEP: "2" }, stdio: "ignore" });
		await new Promise((r) => setTimeout(r, 250));
		const timed = spawnSync(launcher, ["--version"], { encoding: "utf8", env: { ...env, PI_PKG_LOCK_WAIT: "1" } });
		await updateSlow.exited;
		assert(timed.status === 75, `timeout phải exit 75, got ${timed.status}`);
		assert((timed.stderr ?? "").includes("đang cập nhật gói"), `stderr timeout thiếu thông báo: ${timed.stderr}`);

		say("✓ self-test: normal, notify bot working, wait lock, concurrent update, timeout");
		process.exitCode = 0;
	} catch (error) {
		console.error(`✗ ${error.message}`);
		process.exitCode = 1;
	} finally {
		fs.rmSync(tmp, { recursive: true, force: true });
	}
}
