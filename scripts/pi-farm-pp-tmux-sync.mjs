#!/usr/bin/env node
/**
 * pi-farm-pp-tmux-sync.mjs — sinh lại bản copy cục bộ của extension `pp-tmux`
 * sau mỗi lần `pi update pi-farm`.
 *
 * Vì sao cần: `pi-farm` (extension `extensions/pp-tmux.js`) đăng ký tool tên
 * `todo`, trùng tên với tool `todo` của `@99percentpeople/pi-todo`. pi coi
 * trùng tên tool giữa hai extension là lỗi fatal (core/resource-loader.js
 * `detectExtensionConflicts`) → extension của pi-farm KHÔNG load được:
 *
 *   Error: Failed to load extension ".../pi-farm/extensions/pp-tmux.js":
 *   Tool "todo" conflicts with .../@99percentpeople/pi-todo/index.min.js
 *
 * Cách xử lý (đã chọn): giữ pi-todo làm owner của `todo`, tắt extension gốc của
 * pi-farm bằng settings.json, và chạy bản copy đã đổi tên tool thành `pp_todo`:
 *
 *   "packages": [
 *     ...,
 *     { "source": "npm:pi-farm", "extensions": [] }   ← empty array = tắt hết resource
 *   ]                                                   (package vẫn cài, CLI `pp` vẫn chạy)
 *
 * Script này copy `extensions/pp-tmux.js` từ package đang cài sang
 * `<agentDir>/extensions/pi-farm-pp-tmux.js` rồi:
 *
 *   1. đổi import tương đối `../src/*.js` thành nạp lười qua `__piFarmModule()`
 *      (đường dẫn suy ra từ vị trí file extension, KHÔNG hard-code $HOME) — khi
 *      `pi update` tạm xoá `pi-farm/src/*`, extension vẫn load được thay vì giết pi;
 *   2. thay `join(here,"..","package.json")` và cliPath `../bin/pp.js` bằng
 *      `PI_FARM_ROOT` suy ra từ vị trí file extension;
 *   3. đổi `name: "todo"` → `name: "pp_todo"`, label `Todo` → `PP Todo`;
 *   4. tự kiểm tra: không còn static import tới `pi-farm/src`, helper nạp lười có
 *      mặt, còn `pp_todo`, `node --check` parse được — sai thì không ghi (exit 2),
 *      file cũ giữ nguyên.
 *
 * Bản copy import `src/*` sống từ package pi-farm, nên khi pi-farm đổi API
 * trong `src/` hoặc sửa `pp-tmux.js` (thêm tool, đổi anchor), chạy lại script.
 * Script dừng exit 2 khi anchor không khớp thay vì đoán.
 *
 * Dùng:
 *   node scripts/pi-farm-pp-tmux-sync.mjs            # sinh lại (idempotent)
 *   node scripts/pi-farm-pp-tmux-sync.mjs --check    # 0 = khớp bản đang cài, 1 = cần sync
 *   node scripts/pi-farm-pp-tmux-sync.mjs --help
 *
 * Exit code: 0 = đã đồng bộ / đang khớp · 1 = --check thấy lệch · 2 = lỗi môi trường
 * (thiếu pi-farm, anchor/format đổi, validate thất bại, settings chưa tắt bundled).
 *
 * Biến môi trường:
 *   PI_CODING_AGENT_DIR  thư mục config của pi (mặc định ~/.pi/agent)
 *   PI_FARM_DIR          thư mục package pi-farm (mặc định <agentDir>/npm/node_modules/pi-farm)
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const say = (line = "") => process.stdout.write(`${line}\n`);
const complain = (line = "") => process.stderr.write(`${line}\n`);
const die = (line) => {
	complain(`✗ ${line}`);
	process.exit(2);
};

const argv = process.argv.slice(2);
if (argv.includes("-h") || argv.includes("--help")) {
	say(`Dùng: pi-farm-pp-tmux-sync.mjs [--check]

  --check   không ghi; exit 1 nếu bản copy đã cài khác bản sinh từ package hiện tại
  -h, --help
`);
	process.exit(0);
}
const unknown = argv.filter((arg) => arg !== "--check");
if (unknown.length > 0) {
	complain(`tham số không hợp lệ: ${unknown.join(" ")} (xem --help)`);
	process.exit(2);
}
const checkOnly = argv.includes("--check");

const AGENT_DIR = path.resolve(process.env.PI_CODING_AGENT_DIR || path.join(os.homedir(), ".pi", "agent"));
const FARM_DIR = path.resolve(process.env.PI_FARM_DIR || path.join(AGENT_DIR, "npm", "node_modules", "pi-farm"));
const SOURCE_FILE = path.join(FARM_DIR, "extensions", "pp-tmux.js");
const EXTENSIONS_DIR = path.join(AGENT_DIR, "extensions");
const TARGET_FILE = path.join(EXTENSIONS_DIR, "pi-farm-pp-tmux.js");
const SETTINGS_FILE = path.join(AGENT_DIR, "settings.json");
/** Specifier tương đối với file extension trong <agentDir>/extensions/ → package pi-farm. */
const FARM_SPECIFIER = (() => {
	const rel = path.relative(EXTENSIONS_DIR, FARM_DIR).split(path.sep).join("/");
	if (!rel) return ".";
	return rel.startsWith(".") ? rel : `./${rel}`;
})();
/** Các segment dựng `PI_FARM_ROOT = join(dirname(fileURLToPath(import.meta.url)), ...)`. */
const FARM_ROOT_SEGMENTS = FARM_SPECIFIER.split("/").filter((segment) => segment && segment !== ".");

const readIfExists = (file) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : undefined);

// ---------------------------------------------------------------- anchors

const ANCHOR_EXEC = "const execFileAsync = promisify(execFile);";
const ANCHOR_VERSION_JOIN = 'join(here, "..", "package.json")';
const ANCHOR_CLI_PATH = 'join(dirname(fileURLToPath(import.meta.url)), "..", "bin", "pp.js")';
/** Tool trùng tên với @99percentpeople/pi-todo. */
const TOOL_ANCHOR = /name:\s*"todo",(\s*\n\s*)label:\s*"Todo"/;
const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function farmVersion() {
	try {
		return JSON.parse(fs.readFileSync(path.join(FARM_DIR, "package.json"), "utf8")).version ?? "?";
	} catch {
		return "?";
	}
}

function banner(version) {
	return [
		`// AUTO-GENERATED by juju-pi-setup/scripts/pi-farm-pp-tmux-sync.mjs — chạy lại script, ĐỪNG sửa tay.`,
		`// Nguồn: pi-farm@${version} extensions/pp-tmux.js`,
		`// Lý do: pi-farm đăng ký tool "todo" trùng @99percentpeople/pi-todo → pi từ chối load extension.`,
		`// Bản copy đổi tool thành "pp_todo"; extension gốc tắt bằng settings.json:`,
		`//   { "source": "npm:pi-farm", "extensions": [] }`,
		"",
	].join("\n");
}

function transform(source, version) {
	let out = source;

	if (!out.includes(ANCHOR_EXEC)) {
		die(`anchor không thấy trong pp-tmux.js: "${ANCHOR_EXEC}" — pi-farm đổi cấu trúc, cần đọc lại upstream.`);
	}
	if (!out.includes(ANCHOR_VERSION_JOIN)) {
		die(`anchor không thấy: ${ANCHOR_VERSION_JOIN}`);
	}
	if (!out.includes(ANCHOR_CLI_PATH)) {
		die(`anchor không thấy: ${ANCHOR_CLI_PATH}`);
	}
	if (!TOOL_ANCHOR.test(out)) {
		die('không thấy tool `name: "todo", label: "Todo"` — pi-farm đã tự đổi tên? đọc lại upstream trước khi sync.');
	}

	// 1) import tương đối ../src/*.js → specifier tương đối với extension dir.
	out = out.replace(/(["'])\.\.\/src\/([^"']+)\1/g, (_, quote, rest) => `${quote}${FARM_SPECIFIER}/src/${rest}${quote}`);

	// 1b) đổi các static import từ pi-farm/src sang nạp lười: nếu package đang bị
	// `pi update` thay dở (thiếu file) thì extension vẫn load, chỉ tool báo lỗi khi dùng.
	const farmImportPattern = new RegExp(
		`import\\s*\\{([^{}]*?)\\}\\s*from\\s*(["'])${escapeRegExp(FARM_SPECIFIER)}/src/([^"'/]+?)\\.js\\2\\s*;`,
		"g",
	);
	out = out.replace(farmImportPattern, (_match, names, _quote, moduleName) => {
		return `const {${names}} = __piFarmModule(${JSON.stringify(`${moduleName}.js`)});`;
	});
	out = out.replace(
		'import { promisify } from "node:util";',
		'import { promisify } from "node:util";\nimport { createRequire } from "node:module";',
	);

	// 2) PI_FARM_ROOT suy ra từ vị trí file extension: <agentDir>/extensions/ + FARM_SPECIFIER.
	const rootExpr = FARM_ROOT_SEGMENTS.length
		? `join(dirname(fileURLToPath(import.meta.url)), ${FARM_ROOT_SEGMENTS.map((segment) => JSON.stringify(segment)).join(", ")})`
		: "dirname(fileURLToPath(import.meta.url))";
	const helperRoot = rootExpr;
	out = out.replace(
		ANCHOR_EXEC,
		`// Package pi-farm nằm ngoài file này, đường dẫn suy ra từ chính vị trí extension.\n` +
			`const PI_FARM_ROOT = ${rootExpr};\n\n` +
			`// pi-farm/src/* là dependency ngoài: nạp lười để thiếu package tạm thời khi pi update không giết pi.\n` +
			`function __piFarmModule(name) {\n` +
			`  const requireFarm = createRequire(import.meta.url);\n` +
			`  const root = ${helperRoot};\n` +
			`  try {\n` +
			`    return requireFarm(join(root, "src", name));\n` +
			`  } catch (error) {\n` +
			`    const why = error && error.code ? error.code : (error && error.message) || String(error);\n` +
			`    const message = \`pi-farm is unavailable (\${why}): \${name}\`;\n` +
			`    const fail = new Proxy(() => { throw new Error(message); }, {\n` +
			`      apply() { throw new Error(message); },\n` +
			`      get: (_target, key) => {\n` +
			`        if (key === Symbol.toPrimitive || key === "toString" || key === "valueOf") return () => { throw new Error(message); };\n` +
			`        return fail;\n` +
			`      },\n` +
			`    });\n` +
			`    return new Proxy({}, { get: (_target, key) => (key === "__esModule" ? true : fail) });\n` +
			`  }\n` +
			`}\n\n` +
			ANCHOR_EXEC,
	);

	// 3) package version + path tới `pp` CLI đọc theo PI_FARM_ROOT, không theo ../ của file.
	out = out.replace(ANCHOR_VERSION_JOIN, 'join(PI_FARM_ROOT, "package.json")');
	out = out.replace(ANCHOR_CLI_PATH, 'join(PI_FARM_ROOT, "bin", "pp.js")');
	// `here` chỉ phục vụ ANCHOR_VERSION_JOIN; bỏ sau rewrite để không còn biến chết.
	out = out.replace(/^[ \t]*const here = dirname\(fileURLToPath\(import\.meta\.url\)\);\n/gm, "");

	// 4) đổi tên tool trùng với pi-todo.
	out = out.replace(TOOL_ANCHOR, 'name: "pp_todo",$1label: "PP Todo"');

	return banner(version) + out;
}

// ---------------------------------------------------------------- validate

function validate(text) {
	if (text.includes('"../src/')) throw new Error('còn import tương đối "../src/" chưa rewrite');
	if (/\bname:\s*"todo"/.test(text)) throw new Error('còn tool tên "todo" (chưa rename)');
	if (!/\bname:\s*"pp_todo"/.test(text)) throw new Error('không thấy tool "pp_todo"');

	const staticFarmImport = new RegExp(`from\\s*["']${escapeRegExp(FARM_SPECIFIER)}/src/`);
	if (staticFarmImport.test(text)) {
		throw new Error("còn static import tới pi-farm/src — thiếu package tạm thời sẽ giết pi");
	}
	if (!text.includes("function __piFarmModule(")) throw new Error("thiếu helper nạp lười __piFarmModule");
	const lazyModules = [...text.matchAll(/__piFarmModule\(("[^"]+")\)/g)].map((m) => JSON.parse(m[1]));
	for (const expected of ["panel.js", "todo.js", "ppui.js"]) {
		if (!lazyModules.includes(expected)) throw new Error(`không thấy nạp lười pi-farm/src/${expected}`);
	}

	const tmp = path.join(os.tmpdir(), `pp-tmux-sync-${process.pid}.mjs`);
	try {
		fs.writeFileSync(tmp, text);
		execFileSync(process.execPath, ["--check", tmp], { stdio: "pipe" });
	} catch (error) {
		const detail = `${error.stderr ?? error.message}`.trim().split("\n").slice(0, 6).join("\n");
		throw new Error(`node --check thất bại:\n${detail}`);
	} finally {
		fs.rmSync(tmp, { force: true });
	}
}

// ---------------------------------------------------------------- settings check

function warnIfBundledStillEnabled() {
	const raw = readIfExists(SETTINGS_FILE);
	if (raw === undefined) return;
	let settings;
	try {
		settings = JSON.parse(raw);
	} catch {
		complain(`⚠ không parse được ${SETTINGS_FILE} — tự kiểm tra "packages" thủ công.`);
		return;
	}
	const packages = Array.isArray(settings.packages) ? settings.packages : [];
	const entry = packages.find((pkg) => (typeof pkg === "string" ? pkg : pkg?.source)?.includes("pi-farm"));
	if (entry === undefined) {
		complain(`⚠ settings.json không có package pi-farm — bản copy này sẽ không có package để import.`);
		return;
	}
	const disabled = typeof entry === "object" && Array.isArray(entry.extensions) && entry.extensions.length === 0;
	if (!disabled) {
		complain(
			`⚠ ${SETTINGS_FILE}: pi-farm vẫn bật extension gốc (entry ${JSON.stringify(entry)}).\n` +
				`  Sửa thành { "source": "npm:pi-farm", "extensions": [] } để tránh conflict "todo" với @99percentpeople/pi-todo.`,
		);
	}
}

// ---------------------------------------------------------------- main

if (!fs.existsSync(SOURCE_FILE)) {
	die(`không thấy ${SOURCE_FILE} — chạy \`pi install npm:pi-farm\` trước.`);
}
const missingSrc = ["panel.js", "todo.js", "ppui.js"].filter(
	(file) => !fs.existsSync(path.join(FARM_DIR, "src", file)),
);
if (missingSrc.length > 0) {
	die(`pi-farm thiếu src/${missingSrc.join(", src/")} — package cài lỗi?`);
}

const version = farmVersion();
let generated;
try {
	generated = transform(fs.readFileSync(SOURCE_FILE, "utf8"), version);
	validate(generated);
} catch (error) {
	die(`${error.message}\n  Không ghi gì; file cũ giữ nguyên.`);
}

const current = readIfExists(TARGET_FILE);

if (checkOnly) {
	if (current === generated) {
		say(`✓ ${TARGET_FILE} khớp pi-farm@${version} (pp_todo).`);
		process.exit(0);
	}
	say(`✗ ${TARGET_FILE} ${current === undefined ? "chưa có" : "lệch"} so với pi-farm@${version} — chạy lại script không kèm --check.`);
	process.exit(1);
}

warnIfBundledStillEnabled();

if (current === generated) {
	say(`✓ đã đồng bộ sẵn: ${TARGET_FILE} (pi-farm@${version}, tool pp_todo).`);
	process.exit(0);
}

fs.mkdirSync(EXTENSIONS_DIR, { recursive: true });
const tmpTarget = `${TARGET_FILE}.tmp-${process.pid}`;
fs.writeFileSync(tmpTarget, generated);
fs.renameSync(tmpTarget, TARGET_FILE);

say(`${current === undefined ? "+" : "~"} ${TARGET_FILE}`);
say(`  nguồn : pi-farm@${version} extensions/pp-tmux.js`);
say(`  đổi   : tool "todo" → "pp_todo"; import ../src/* → nạp lười ${FARM_SPECIFIER}/src/*`);
say("");
say("→ khởi động lại pi (hoặc /reload) để load bản mới. Chạy lại script sau MỖI lần `pi update pi-farm`.");
process.exit(0);
