#!/usr/bin/env node
/**
 * pi-setup-patch-extensions.mjs — vá các lỗi trong package bên thứ ba đang cài.
 * Hai vá đầu là lỗi "stale extension ctx": pi coi MỌI truy cập vào ctx cũ là
 * lỗi fatal và GIẾT tiến trình pi (in stack trace ra shell) ở lần `/reload`
 * kế tiếp.
 *
 * Cơ chế chung của ba bản vá stale-ctx: `/reload`, `newSession()`, `fork()`,
 * `switchSession()` invalidate runner cũ; extension nào giữ `ctx` trong closure của
 * một hàm chạy lại sau đó
 * (render của footer/widget, factory, callback hoãn bằng microtask) sẽ ném:
 *
 *   Error: This extension ctx is stale after session replacement or reload.
 *
 * Bảy bản vá đang có (ba bản vá stale-ctx, một bản vá phân giải module, một bản vá
 * headless/RPC, hai bản vá bind Tailscale cho pi-session-inspector):
 *
 *   pi-footer  — `render()` gọi `collectStatuslineData(ctx, …)` → `ctx.getContextUsage()`.
 *                Vá: bọc trong try/catch, trả `[]` cho frame cũ (footer được áp lại
 *                bằng ctx mới ở `session_start` kế tiếp).
 *
 *   pi-goal-x  — widget factory của goal truyền cho host hai getter chạy ở MỖI frame
 *                (`getSettings` → `loadGoalSettings(ctx.cwd)`, `getLedgerEvents` →
 *                `goalActivityEvents(ctx, …)`). Vá: chụp `cwd` (chuỗi thuần) lúc đăng ký
 *                widget rồi dùng nó trong getter → đường render không còn chạm ctx.
 *
 *   auto-permission-system — command \`/permission-mode\` (extensions/permission-mode.ts)
 *                mở selector bằng \`await askQueued(context, …)\` rồi dùng tiếp \`context\`.
 *                Nếu session bị reload/thay thế lúc selector còn mở, pi invalidate ctx cũ;
 *                handler resume sau await và chạm \`context.cwd\`/\`context.ui\` → ném lỗi
 *                "This extension ctx is stale…" và lệnh thất bại (mất luôn thay đổi mode).
 *                Vá: bọc \`pickMode(...)\` trong try/catch ở handler, nuốt đúng lỗi stale
 *                ctx (các lỗi khác vẫn ném lại).
 *
 *   node-notifier — KHÔNG phải stale ctx: `node-notifier` 12.x là ESM-only, chỉ có
 *                `"type": "module"` + `"exports"`, KHÔNG có `"main"`. Bản `@pi-unipi/notify`
 *                mới (3.0.x) phụ thuộc `node-notifier@^12.1.0`; nhánh phân giải module
 *                kiểu cũ mà pi/jiti dùng (đọc `main`, fallback `index.js`) không thấy file
 *                nào nên extension notify chết ngay lúc load:
 *
 *                  Failed to load extension: Cannot find module
 *                  '…/npm/node_modules/node-notifier/index.js'.
 *                  Please verify that the package.json has a valid "main" entry
 *
 *                Vá: thêm `"main": "./dist/index.js"` vào package.json của package
 *                (resolver chuẩn ESM vẫn dùng `exports`; `main` chỉ để nhánh cũ resolve
 *                được). Đây là bản vá duy nhất sửa `.json` chứ không sửa source `.ts`,
 *                nên nó tự kiểm tra bằng `JSON.parse` thay vì parser TypeScript.
 *
 *   pi-session-recap — @tmustier/pi-session-recap 0.6.1: `showRecap()` lấy `const document =
 *                tui.children[0]` sau `ctx.ui.setWidget(...)`. Trong RPC/headless
 *                (`pi --mode rpc --session <file>`), `ctx.hasUI` vẫn truthy nhưng Pi không
 *                gọi factory của setWidget nên `tui` là undefined → TypeError ngay khi
 *                reopen session có entry `session-recap` (generateAndShow → showRecap),
 *                giết pi trước khi trả lời get_state. Vá: optional chain `tui?.children[0]`,
 *                thoát nhánh fullscreen khi `!tui`, và bỏ qua draft recap khi
 *                `!process.stdout.isTTY` để không gọi model trong RPC.
 *
 *   pi-session-inspector — @twkrash/pi-session-inspector UI server bind cứng
 *                `127.0.0.1`, kiểm Host/Origin = `127.0.0.1:<port>`, CSP chỉ cho
 *                `ws://127.0.0.1:<port>` và chỉ nhận peer loopback. Vá hai file:
 *                `ui/server.ts` (bind IPv4 `tailscale0` hoặc env
 *                `PI_SESSION_INSPECTOR_HOST`, Host/Origin/CSP theo host đó) và
 *                `ui/live-channel.ts` (peer chấp nhận loopback + dải Tailscale
 *                100.64.0.0/10, upgrade host lấy theo origin).
 *
 * Vì sao cần script này trong repo: bản vá nằm trong `node_modules` nên
 * `pi update <package>` / cài lại SẼ ghi đè. Chạy lại script sau mỗi lần update.
 *
 * Dùng:
 *   node scripts/pi-setup-patch-extensions.mjs            # vá tất cả (idempotent)
 *   node scripts/pi-setup-patch-extensions.mjs --check    # chỉ kiểm tra, không ghi
 *   node scripts/pi-setup-patch-extensions.mjs --help
 *
 * Exit code: 0 = tất cả đã vá (hoặc vừa vá xong) · 1 = còn bản chưa vá khi chạy
 * `--check` (hoặc ghi xong mà không thấy guard → tự khôi phục từ backup) ·
 * 2 = lỗi môi trường (không thấy package, code đã đổi cấu trúc nên anchor không khớp,
 * file đang lỗi cú pháp sẵn, hoặc bản vá sinh ra mã không parse được — cả hai
 * trường hợp sau đều KHÔNG ghi gì).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { stripTypeScriptTypes } from "node:module";

const say = (line = "") => process.stdout.write(`${line}\n`);
const complain = (line = "") => process.stderr.write(`${line}\n`);

// stripTypeScriptTypes (parser TS của Node) còn experimental nên mỗi lần gọi in một
// ExperimentalWarning; chặn đúng cảnh báo đó để output của script vẫn đọc được.
const emitWarning = process.emit;
process.emit = function (name, data, ...rest) {
	if (name === "warning" && data?.name === "ExperimentalWarning" && /stripTypeScriptTypes/i.test(String(data?.message))) return false;
	return emitWarning.call(process, name, data, ...rest);
};

/** pi cài package vào cây npm riêng của config dir. */
function agentDir() {
	return process.env.PI_CODING_AGENT_DIR || path.join(os.homedir(), ".pi", "agent");
}

function packageFile(relative) {
	return path.join(agentDir(), "npm", "node_modules", relative);
}

/** Các dòng của `source`, giữ nguyên ký tự xuống dòng và thứ tự. */
function splitLines(source) {
	return source.split("\n");
}

function indentOf(line) {
	return line.slice(0, line.length - line.trimStart().length);
}

/**
 * Thay mọi dòng có nội dung (đã trim) khớp `from` bằng `indent + to`, và yêu cầu
 * đúng `count` lần khớp — lệch nghĩa là upstream đã đổi code, phải xem lại tay.
 */
function replaceLines(lines, from, to, count, label) {
	let seen = 0;
	const out = lines.map((line) => {
		if (line.trim() !== from) return line;
		seen += 1;
		return `${indentOf(line)}${to}`;
	});
	if (seen !== count) {
		throw new Error(`${label}: khớp ${seen} lần, cần đúng ${count} lần — bản cài đã đổi cấu trúc, mở file xem lại trước khi vá.`);
	}
	return out;
}

const PI_FOOTER_ANCHOR = [
	"        render(width: number): string[] {",
	"          const data = collectStatuslineData(ctx, pi, footerData, eventWidgets.values, {",
	"            config,",
	"            requestRender: () => tui.requestRender(),",
	"            textVerbosity: liveTextVerbosity,",
	"          });",
].join("\n");

const PI_FOOTER_REPLACEMENT = [
	"        render(width: number): string[] {",
	"          let data: StatuslineData;",
	"          try {",
	"            data = collectStatuslineData(ctx, pi, footerData, eventWidgets.values, {",
	"              config,",
	"              requestRender: () => tui.requestRender(),",
	"              textVerbosity: liveTextVerbosity,",
	"            });",
	"          } catch {",
	"            // ctx is invalidated by ctx.reload()/newSession(), and pi treats any use of an",
	"            // invalidated ctx as fatal. The next session_start re-applies this footer with a",
	"            // fresh ctx, so skip this frame rather than throwing out of render.",
	"            return [];",
	"          }",
].join("\n");

const PERMISSION_MODE_ANCHOR = [
	"\t\thandler: async (_args, context) => pickMode(pi, context, yoloState),",
].join("\n");

const PERMISSION_MODE_REPLACEMENT = [
	"\t\thandler: async (_args, context) => {",
	"\t\t\ttry {",
	"\t\t\t\tawait pickMode(pi, context, yoloState);",
	"\t\t\t} catch (error) {",
	"\t\t\t\t// pi invalidates this ctx on /reload or session replacement. A selector still open at",
	"\t\t\t\t// that moment resumes after the await, and any ctx access throws as fatal; drop the",
	"\t\t\t\t// stale invocation instead of surfacing it as a failed slash command.",
	"\t\t\t\tif (error instanceof Error && error.message.includes(\"This extension ctx is stale\")) return;",
	"\t\t\t\tthrow error;",
	"\t\t\t}",
	"\t\t},",
].join("\n");

const GOAL_WIDGET_MARK = "const goalCwd = ctx.cwd;";

const RECAP_SHOW_ANCHOR = [
	"\t// Pi mounts the scrollable document as its first TUI child.",
	"\tconst document = tui.children[0];",
	"\tif (tui.mode !== \"fullscreen\" || !(document instanceof Container)) {",
].join("\n");

const RECAP_SHOW_REPLACEMENT = [
	"\t// Headless hosts (RPC/non-TTY) still report hasUI, but Pi never invokes the setWidget",
	"\t// factory, so `tui` stays undefined; fall back to the plain aboveEditor widget.",
	"\tconst document = tui?.children[0];",
	"\tif (!tui || tui.mode !== \"fullscreen\" || !(document instanceof Container)) {",
].join("\n");

const RECAP_DRAFT_ANCHOR = [
	"\t\tif (!ctx.hasUI) return;",
	"\t\tconst projection = ctx.sessionManager.buildSessionProjection();",
].join("\n");

const RECAP_DRAFT_REPLACEMENT = [
	"\t\tif (!ctx.hasUI || !process.stdout.isTTY) return;",
	"\t\tconst projection = ctx.sessionManager.buildSessionProjection();",
].join("\n");

const FALLBACK_NETWORK_STATUS_ANCHOR = [
	"  if (/^\\s*(?:error:\\s*)?(?:connection error|request timed out|fetch failed|terminated)[.!]?\\s*$/i.test(message) ||",
	"      /^\\s*(?:error:\\s*)?request timed out\\.\\s+\\S/i.test(message) ||",
	"      /\\b(?:ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT)\\b/.test(message)) return observedStatus ?? 503;",
].join("\n");

const FALLBACK_NETWORK_STATUS_REPLACEMENT = [
	"  if (/^\\s*(?:error:\\s*)?(?:connection error|request timed out|fetch failed|terminated)(?:[.:!].*)?\\s*$/i.test(message) ||",
	"      /\\b(?:ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|UND_ERR_SOCKET)\\b/.test(message) ||",
	"      /\\bother side closed\\b/i.test(message)) return observedStatus ?? 503;",
].join("\n");

const INSPECTOR_SERVER_ANCHORS = [
	[
		"os import",
		'import { randomUUID } from "node:crypto";',
		[
			'import { randomUUID } from "node:crypto";',
			'import { networkInterfaces } from "node:os";',
		].join("\n"),
	],
	[
		"csp signature",
		"const serverCsp = (port: number): string =>",
		"function inspectBindHost(): string {\n	const override = process.env.PI_SESSION_INSPECTOR_HOST;\n\tif (override) return override;\n\tconst entries = networkInterfaces().tailscale0 || [];\n\tconst ipv4 = entries.find((entry) => entry && (entry.family === \"IPv4\" || entry.family === 4));\n\treturn ipv4 ? ipv4.address : \"127.0.0.1\";\n}\n\nconst serverCsp = (port: number, host = \"127.0.0.1\"): string =>",
	],
	[
		"csp websocket",
		"`default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self' ws://127.0.0.1:${port}; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;",
		"`default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self' ws://${host}:${port}; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;",
	],
	[
		"running host field",
		"type Running = {\n  server: Server;\n  port: number;\n  origin: string;",
		"type Running = {\n  server: Server;\n  port: number;\n  host: string;\n  origin: string;",
	],
	[
		"state host",
		"    server: createServer({ requireHostHeader: false }),\n    port: 0,\n    origin: \"\",",
		"    server: createServer({ requireHostHeader: false }),\n    port: 0,\n    host: inspectBindHost(),\n    origin: \"\",",
	],
	[
		"expected host",
		"  const expectedHost = `127.0.0.1:${state.port}`;",
		"  const expectedHost = `${state.host}:${state.port}`;",
	],
	[
		"sendAsset signature",
		"  head: boolean,\n  port: number,\n): void {",
		"  head: boolean,\n  port: number,\n  host: string,\n): void {",
	],
	[
		"sendAsset csp call",
		'    "content-security-policy": serverCsp(port),',
		'    "content-security-policy": serverCsp(port, host),',
	],
	[
		"sendAsset call",
		"    sendAsset(res, asset, head, state.port);",
		"    sendAsset(res, asset, head, state.port, state.host);",
	],
	[
		"listen host",
		'    state.server.listen(0, "127.0.0.1", () => {',
		"    state.server.listen(0, state.host, () => {",
	],
	[
		"origin host",
		"  state.origin = `http://127.0.0.1:${state.port}`;",
		"  state.origin = `http://${state.host}:${state.port}`;",
	],
];

const INSPECTOR_LIVE_PEER_ANCHOR = [
	"export function isLoopbackPeer(address: string | undefined): boolean {",
	'  return address === "127.0.0.1" || address === "::ffff:127.0.0.1";',
	"}",
].join("\n");
const INSPECTOR_LIVE_PEER_REPLACEMENT = [
	"export function isLoopbackPeer(address: string | undefined): boolean {",
	'  if (address === "127.0.0.1" || address === "::ffff:127.0.0.1") return true;',
	'  const ipv4 = address?.startsWith("::ffff:") ? address.slice(7) : address;',
	'  const octets = ipv4?.split(".") ?? [];',
	'  if (octets.length !== 4) return false;',
	"  const second = Number(octets[1]);",
	'  return octets[0] === "100" && Number.isInteger(second) && second >= 64 && second <= 127;',
	"}",
].join("\n");

const INSPECTOR_LIVE_HOST_ANCHOR = [
	"function expectedUpgradeHost(origin: string): string | undefined {",
	"  try {",
	"    return `127.0.0.1:${new URL(origin).port}`;",
	"  } catch {",
	"    return undefined;",
	"  }",
	"}",
].join("\n");
const INSPECTOR_LIVE_HOST_REPLACEMENT = [
	"function expectedUpgradeHost(origin: string): string | undefined {",
	"  try {",
	"    return new URL(origin).host;",
	"  } catch {",
	"    return undefined;",
	"  }",
	"}",
].join("\n");

const PATCHES = [
	{
		id: "pi-footer",
		package: "pi-footer",
		file: path.join("pi-footer", "src", "index.ts"),
		summary: "footer render đọc ctx.getContextUsage() sau /reload",
		isPatched(source) {
			return source.includes("            return [];\n          }\n          const lines = renderStatuslines(widgetStore, data, width, {");
		},
		apply(source) {
			const matches = source.split(PI_FOOTER_ANCHOR).length - 1;
			if (matches !== 1) {
				throw new Error(`pi-footer: khớp anchor ${matches} lần, cần đúng 1 — hàm render đã đổi cấu trúc.`);
			}
			return source.replace(PI_FOOTER_ANCHOR, PI_FOOTER_REPLACEMENT);
		},
	},
	{
		id: "goal-x",
		package: "pi-goal-x",
		file: path.join("pi-goal-x", "extensions", "goal-state.ts"),
		summary: "widget goal gọi getSettings/getLedgerEvents với ctx ở mỗi frame render",
		isPatched(source) {
			// Negative checks phải khoanh đúng hai getter của widget: `loadGoalSettings(ctx.cwd)` còn
			// xuất hiện ở các handler khác (ví dụ `loadGoalSettings(ctx.cwd).hideUnfocusedBanner`),
			// những chỗ đó chạy trong handler chứ không phải trong đường render nên giữ nguyên.
			const captures = source.split(GOAL_WIDGET_MARK).length - 1;
			// pi-goal-x 0.32.x đã fix upstream: factory chụp `goalCwd` + `storage`
			// (goalStorageContext) lúc đăng ký → getter không còn chạm ctx. Nhận dạng
			// cả hai shape: bản vá bằng script này và bản fix sẵn từ npm.
			const upstreamFixed =
				source.includes("getSettings: () => loadGoalSettings(goalCwd),") &&
				source.includes("goalActivityEvents(storage, state.goal.id)");
			const scriptPatched =
				captures === 2 &&
				source.includes("getSettings: () => loadGoalSettings(goalCwd),") &&
				source.includes("goalActivityEvents({ cwd: goalCwd }, state.goal.id)");
			// pi-goal-x 0.36.x tách widget sang goal-view.ts và chụp cwd/storage ở đó;
			// goal-state.ts không còn các dòng anchor cũ.
			const viewPath = packageFile(path.join("pi-goal-x", "extensions", "goal-view.ts"));
			const view = fs.existsSync(viewPath) ? fs.readFileSync(viewPath, "utf8") : "";
			const upstreamViewFixed =
				view.includes("const cwd = ctx.cwd;") &&
				view.includes("const storage = goalStorageContext(ctx);") &&
				view.includes("goalActivityEvents(storage, session.goal.id)") &&
				!view.includes("goalActivityEvents(ctx,");
			return (
				(upstreamFixed || scriptPatched || upstreamViewFixed) &&
				!source.includes("getSettings: () => loadGoalSettings(ctx.cwd),") &&
				!source.includes("goalActivityEvents(ctx, state.goal.id)")
			);
		},
		apply(source) {
			let lines = splitLines(source);
			lines = replaceLines(
				lines,
				"getSettings: () => loadGoalSettings(ctx.cwd),",
				"getSettings: () => loadGoalSettings(goalCwd),",
				2,
				"goal-x getSettings",
			);
			lines = replaceLines(
				lines,
				"getLedgerEvents: () => state.goal ? goalActivityEvents(ctx, state.goal.id) : [],",
				"getLedgerEvents: () => state.goal ? goalActivityEvents({ cwd: goalCwd }, state.goal.id) : [],",
				2,
				"goal-x getLedgerEvents",
			);
			// `cwd` là chuỗi thuần, chụp ngay lúc đăng ký widget (ctx còn hợp lệ) → getter
			// không còn chạm ctx nữa. Trim vẫn giữ nguyên hành vi: cùng cwd, cùng file settings.
			let inserted = 0;
			const withCapture = [];
			for (let i = 0; i < lines.length; i += 1) {
				const line = lines[i];
				const next = lines[i + 1];
				if (line.trim() === "ctx.ui.setWidget(" && next && next.trim() === "GOAL_WIDGET_KEY,") {
					const indent = indentOf(line);
					withCapture.push(`${indent}// The widget getters below run inside pi's render loop, and pi invalidates an extension's ctx`);
					withCapture.push(`${indent}// on /reload or session replacement: touching ctx there throws and pi treats it as fatal. \`cwd\` is`);
					withCapture.push(`${indent}// a plain string, so capture it here (while the ctx is valid) and let the getters read that.`);
					withCapture.push(`${indent}${GOAL_WIDGET_MARK}`);
					inserted += 1;
				}
				withCapture.push(line);
			}
			if (inserted !== 2) {
				throw new Error(`goal-x: thấy ${inserted} chỗ đăng ký widget (cần 2) — bản cài đã đổi cấu trúc.`);
			}
			return withCapture.join("\n");
		},
	},
	{
		id: "auto-permission-system",
		package: "auto-permission-system",
		file: path.join("auto-permission-system", "extensions", "permission-mode.ts"),
		summary: "/permission-mode thất bại với stale-ctx khi đang mở selector mà session reload/thay thế",
		isPatched(source) {
			return source.includes("await pickMode(pi, context, yoloState);") && source.includes("This extension ctx is stale");
		},
		apply(source) {
			const matches = source.split(PERMISSION_MODE_ANCHOR).length - 1;
			if (matches !== 1) {
				throw new Error(`auto-permission-system: khớp anchor ${matches} lần, cần đúng 1 — handler command đã đổi cấu trúc.`);
			}
			return source.replace(PERMISSION_MODE_ANCHOR, PERMISSION_MODE_REPLACEMENT);
		},
	},
	{
		id: "node-notifier-main",
		package: "node-notifier",
		file: path.join("node-notifier", "package.json"),
		summary: '12.x là ESM-only (chỉ "exports", không "main") → resolver kiểu cũ tìm <pkg>/index.js, @pi-unipi/notify không load được',
		isPatched(source) {
			return JSON.parse(source).main === "./dist/index.js";
		},
		apply(source) {
			const pkg = JSON.parse(source);
			// Chỉ thêm main: resolver chuẩn ESM vẫn dùng exports, còn nhánh phân giải
			// kiểu cũ (đọc main rồi fallback index.js) không còn trỏ vào file không tồn tại.
			pkg.main = "./dist/index.js";
			return `${JSON.stringify(pkg, null, 2)}\n`;
		},
		// package.json không phải TypeScript — kiểm tra bằng JSON.parse.
		validate(text) {
			JSON.parse(text);
		},
	},
	{
		id: "pi-session-recap",
		package: "@tmustier/pi-session-recap",
		file: path.join("@tmustier", "pi-session-recap", "index.ts"),
		summary: "showRecap đọc tui.children[0] khi RPC/headless (tui undefined) → TypeError giết pi lúc reopen session có recap",
		isPatched(source) {
			return source.includes("const document = tui?.children[0];") && source.includes("if (!ctx.hasUI || !process.stdout.isTTY) return;");
		},
		apply(source) {
			const showMatches = source.split(RECAP_SHOW_ANCHOR).length - 1;
			if (showMatches !== 1) {
				throw new Error(`pi-session-recap: khớp anchor showRecap ${showMatches} lần, cần đúng 1 — hàm đã đổi cấu trúc.`);
			}
			const draftMatches = source.split(RECAP_DRAFT_ANCHOR).length - 1;
			if (draftMatches !== 1) {
				throw new Error(`pi-session-recap: khớp anchor draft ${draftMatches} lần, cần đúng 1 — generateAndShow đã đổi cấu trúc.`);
			}
			return source.replace(RECAP_SHOW_ANCHOR, RECAP_SHOW_REPLACEMENT).replace(RECAP_DRAFT_ANCHOR, RECAP_DRAFT_REPLACEMENT);
		},
	},
	{
		id: "pi-model-fallback-network-status",
		package: "pi-model-fallback",
		file: path.join("pi-model-fallback", "lib", "error-status.ts"),
		summary: '"Connection error.: ..." + UND_ERR_SOCKET không khớp regex neo cuối → không đổi sang provider fallback',
		isPatched(source) {
			return source.includes("UND_ERR_SOCKET");
		},
		apply(source) {
			const matches = source.split(FALLBACK_NETWORK_STATUS_ANCHOR).length - 1;
			if (matches !== 1) {
				throw new Error(`pi-model-fallback: khớp anchor network status ${matches} lần, cần đúng 1 — error-status.ts đã đổi cấu trúc.`);
			}
			return source.replace(FALLBACK_NETWORK_STATUS_ANCHOR, FALLBACK_NETWORK_STATUS_REPLACEMENT);
		},
	},
	{
		id: "pi-session-inspector-ui-tailnet",
		package: "@twkrash/pi-session-inspector",
		file: path.join("@twkrash", "pi-session-inspector", "src", "ui", "server.ts"),
		summary: "pi-session-inspector UI bind 127.0.0.1/Host 127.0.0.1 → không xem được qua Tailscale",
		isPatched(source) {
			return (
				source.includes('import { networkInterfaces } from "node:os";') &&
				source.includes("function inspectBindHost(): string {") &&
				source.includes("host: string;") &&
				source.includes("const expectedHost = `${state.host}:${state.port}`;") &&
				source.includes("serverCsp(port, host)") &&
				source.includes("state.server.listen(0, state.host, () => {") &&
				source.includes("state.origin = `http://${state.host}:${state.port}`;")
			);
		},
		apply(source) {
			let patched = source;
			for (const [label, anchor, replacement] of INSPECTOR_SERVER_ANCHORS) {
				const matches = patched.split(anchor).length - 1;
				if (matches !== 1) {
					throw new Error(`pi-session-inspector ui: khớp ${label} ${matches} lần, cần đúng 1 — server.ts đã đổi cấu trúc.`);
				}
				patched = patched.replace(anchor, replacement);
			}
			return patched;
		},
	},
	{
		id: "pi-session-inspector-live-tailnet",
		package: "@twkrash/pi-session-inspector",
		file: path.join("@twkrash", "pi-session-inspector", "src", "ui", "live-channel.ts"),
		summary: "pi-session-inspector từ chối peer/upgrade ngoài loopback → WebSocket live qua Tailscale không mở",
		isPatched(source) {
			return (
				source.includes('address?.startsWith("::ffff:")') &&
				source.includes("return new URL(origin).host;")
			);
		},
		apply(source) {
			let patched = source;
			for (const [label, anchor, replacement] of [
				["loopback peer", INSPECTOR_LIVE_PEER_ANCHOR, INSPECTOR_LIVE_PEER_REPLACEMENT],
				["upgrade host", INSPECTOR_LIVE_HOST_ANCHOR, INSPECTOR_LIVE_HOST_REPLACEMENT],
			]) {
				const matches = patched.split(anchor).length - 1;
				if (matches !== 1) {
					throw new Error(`pi-session-inspector live: khớp ${label} ${matches} lần, cần đúng 1 — live-channel.ts đã đổi cấu trúc.`);
				}
				patched = patched.replace(anchor, replacement);
			}
			return patched;
		},
		// live-channel.ts có parameter property (`constructor(readonly x = ...)`) mà
		// stripTypeScriptTypes mode `strip` của Node không parse được — chỉ kiểm
		// cân bằng ngoặc thay vì parser TS.
		validate(text) {
			const open = (text.match(/\{/g) || []).length;
			const close = (text.match(/\}/g) || []).length;
			if (open !== close) throw new Error(`ngoặc lệch: { ${open} } ${close}`);
		},
	},
];

const checkOnly = process.argv.includes("--check");
for (const arg of process.argv.slice(2)) {
	if (arg === "--check") continue;
	if (arg === "--help" || arg === "-h") {
		say("Dùng: node scripts/pi-setup-patch-extensions.mjs [--check]");
		process.exit(0);
	}
	complain(`tham số lạ: ${arg} (chỉ có --check)`);
	process.exit(2);
}

const results = [];
let environmentError = false;

// Patch nào sửa JSON thì tự khai `validate`; mặc định là parser TypeScript của Node.
const defaultValidate = (text) => stripTypeScriptTypes(text, { mode: "strip" });
const validateOf = (patch) => patch.validate ?? defaultValidate;

for (const patch of PATCHES) {
	const file = packageFile(patch.file);
	if (!fs.existsSync(file)) {
		complain(`[${patch.id}] không thấy ${file}`);
		complain(`          → máy này chưa cài npm:${patch.package}, hoặc pi đổi layout thư mục npm/.`);
		environmentError = true;
		continue;
	}

	const source = fs.readFileSync(file, "utf8");

	// File hỏng cú pháp là sự cố, không phải trạng thái "đã vá": báo lỗi và exit khác 0.
	try {
		validateOf(patch)(source);
	} catch (error) {
		complain(`[${patch.id}] file đang lỗi cú pháp — không phải trạng thái "đã vá" (${error.message})`);
		complain(`          ${file}`);
		complain(`          → cài lại package, hoặc khôi phục từ ${file}.bak-pi-setup-patch rồi chạy lại.`);
		results.push({ id: patch.id, status: "broken" });
		environmentError = true;
		continue;
	}

	if (patch.isPatched(source)) {
		say(`[${patch.id}] đã vá trước đó — ${patch.summary}`);
		results.push({ id: patch.id, status: "already" });
		continue;
	}

	if (checkOnly) {
		complain(`[${patch.id}] CHƯA VÁ — ${patch.summary}`);
		results.push({ id: patch.id, status: "missing" });
		continue;
	}

	let patched;
	try {
		patched = patch.apply(source);
	} catch (error) {
		complain(`[${patch.id}] ${error.message}`);
		environmentError = true;
		continue;
	}

	// Kiểm cú pháp bản nháp TRƯỚC khi chạm file thật: lỗi thì không ghi gì.
	const validate = validateOf(patch);
	try {
		validate(patched);
	} catch (error) {
		complain(`[${patch.id}] bản vá sinh mã không parse được — KHÔNG ghi (${error.message})`);
		complain(`          ${file}`);
		results.push({ id: patch.id, status: "rejected" });
		environmentError = true;
		continue;
	}

	const backup = `${file}.bak-pi-setup-patch`;
	if (!fs.existsSync(backup)) fs.copyFileSync(file, backup);

	const tmp = `${file}.tmp-pi-setup-patch-${process.pid}`;
	fs.writeFileSync(tmp, patched);
	fs.renameSync(tmp, file);

	// Tự kiểm tra sau khi ghi: file phải parse được và phải mang guard thật.
	try {
		validate(fs.readFileSync(file, "utf8"));
	} catch (error) {
		fs.copyFileSync(backup, file);
		complain(`[${patch.id}] ghi xong nhưng file không parse được (${error.message}) → đã khôi phục file gốc từ backup.`);
		results.push({ id: patch.id, status: "reverted" });
		continue;
	}
	if (!patch.isPatched(fs.readFileSync(file, "utf8"))) {
		fs.copyFileSync(backup, file);
		complain(`[${patch.id}] ghi xong nhưng không thấy guard → đã khôi phục file gốc từ backup.`);
		results.push({ id: patch.id, status: "reverted" });
		continue;
	}

	say(`[${patch.id}] ĐÃ VÁ — ${patch.summary}`);
	say(`          ${file}`);
	results.push({ id: patch.id, status: "patched" });
}

const missing = results.filter((r) => r.status === "missing").length;
const reverted = results.filter((r) => r.status === "reverted").length;

if (!checkOnly && !environmentError && !reverted) {
	say("");
	say("→ khởi động lại pi (hoặc /reload) để dùng bản vá; chạy lại script này sau MỖI lần `pi update` package.");
}

if (environmentError || reverted) process.exit(2);
if (checkOnly && missing) process.exit(1);
process.exit(0);
