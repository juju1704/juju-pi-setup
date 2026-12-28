#!/usr/bin/env node
/**
 * pi-setup-patch-privacy-hook.mjs — keep one privacy approval usable for the
 * rest of the session instead of burning it on the first retry.
 *
 * The shipped AgentKit hook deletes an allow-once grant the moment an
 * APPROVED: retry passes. A bot that reads a protected .env file twice in a
 * row (grep first, then python) is blocked again, and every new block looks
 * like a tool error. This patch keeps the consumed grant valid for 4 hours and
 * explains the exact marker placement.
 *
 * The file lives under ~/.pi/agent/extensions/agentkit-hooks-engineer (not in
 * npm), so pi update does not touch it, but reinstalling AgentKit does.
 * Run this script again after reinstalling the hooks kit.
 *
 * Usage:
 *   node scripts/pi-setup-patch-privacy-hook.mjs            # apply
 *   node scripts/pi-setup-patch-privacy-hook.mjs --check    # report only
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const checkOnly = process.argv.includes("--check");
const file = path.join(
	os.homedir(),
	".pi",
	"agent",
	"extensions",
	"agentkit-hooks-engineer",
	"hooks",
	"privacy-block.cjs",
);

const REPS = [
	{
		name: "approved-grant-ttl-constant",
		from: "const GRANT_TTL_MS = 15 * 60 * 1000;\nconst GRANT_SCHEMA_VERSION = 1;",
		to:
			"const GRANT_TTL_MS = 15 * 60 * 1000;\n" +
			"// After the first APPROVED: retry succeeds, keep that path approved for the\n" +
			"// rest of the session (marker still required on every later call).\n" +
			"const APPROVED_GRANT_TTL_MS = 4 * 60 * 60 * 1000;\n" +
			"const GRANT_SCHEMA_VERSION = 1;",
	},
	{
		name: "preserve-approved-grant-on-block",
		from:
			"    const target = grantFilePath(directory, grant);\n" +
			"    const temporary = `${target}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;\n" +
			"    const value = { schemaVersion: GRANT_SCHEMA_VERSION, ...grant, createdAt: now, expiresAt: now + GRANT_TTL_MS };",
		to:
			"    const target = grantFilePath(directory, grant);\n" +
			"    const current = readGrant(target);\n" +
			"    if (current && current.approved === true && grantMatches(current, grant, now)) return true;\n" +
			"    const temporary = `${target}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;\n" +
			"    const value = { schemaVersion: GRANT_SCHEMA_VERSION, ...grant, approved: false, createdAt: now, expiresAt: now + GRANT_TTL_MS };",
	},
	{
		name: "reusable-approve-grant",
		from:
			"function consumeGrant(directory, grant, now = Date.now()) {\n" +
			"  return takeGrant(directory, grant, now) !== null;\n" +
			"}",
		to:
			"function approveGrant(directory, grant, now = Date.now()) {\n" +
			"  const filePath = grantFilePath(directory, grant);\n" +
			"  const stored = readGrant(filePath);\n" +
			"  if (!grantMatches(stored, grant, now)) return null;\n" +
			"  const refreshed = { ...stored, approved: true, expiresAt: now + APPROVED_GRANT_TTL_MS };\n" +
			"  try {\n" +
			"    const temporary = `${filePath}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;\n" +
			"    fs.writeFileSync(temporary, JSON.stringify(refreshed), { mode: 0o600, flag: 'wx' });\n" +
			"    fs.renameSync(temporary, filePath);\n" +
			"    return refreshed;\n" +
			"  } catch {\n" +
			"    return null;\n" +
			"  }\n" +
			"}",
	},
	{
		name: "grant-approve-call",
		from: "      const grant = takeGrant(directory, grantFor(access));",
		to: "      const grant = approveGrant(directory, grantFor(access));",
	},
	{
		name: "block-message-guidance",
		from:
			"      '  If the user approves: retry the same tool call once, unchanged except that each',\n" +
			"      '  protected path above is prefixed with APPROVED: . AgentKit removes the prefix before',\n" +
			"      `  the tool runs. The approval covers one ${operation} of these paths in this session`,\n" +
			"      `  and expires in ${Math.round(GRANT_TTL_MS / 60000)} minutes.`,",
		to:
			"      '  If the user approves: retry the same tool call, unchanged except that APPROVED: is placed',\n" +
			"      '  IMMEDIATELY before EACH protected path above (never before the command name, and with no',\n" +
			"      '  space after the colon). Every protected path in the command needs its own marker.',\n" +
			"      '  Do the whole read/use in ONE command: do not spend the approval on a probe such as ls or',\n" +
			"      '  head, and do not create temporary files whose name contains .env.',\n" +
			"      `  After it passes, the approval stays valid for ${operation} of these paths for`,\n" +
			"      `  ${Math.round(APPROVED_GRANT_TTL_MS / 3600000)} hours in this session (marker still required).`,",
	},
	{
		name: "reason-wording",
		from: "      const reason = `Privacy: one-time ${result.operation} of ${displayPath(path.basename(result.filePath))} approved in chat`;",
		to: "      const reason = `Privacy: ${result.operation} of ${displayPath(path.basename(result.filePath))} approved for this session`;",
	},
	{
		name: "export-approve-grant",
		from: "  consumeGrant,",
		to: "  approveGrant,\n  consumeGrant: approveGrant,",
	},
];

if (!fs.existsSync(file)) {
	process.stderr.write(`không thấy ${file}\n`);
	process.exit(2);
}

let source = fs.readFileSync(file, "utf8");
const already =
	source.includes("APPROVED_GRANT_TTL_MS") &&
	source.includes("function approveGrant(") &&
	source.includes("approveGrant(directory, grantFor(access))");

if (already) {
	process.stdout.write("[privacy-hook] đã vá trước đó — grant APPROVED: dùng lại được 4 giờ trong phiên\n");
	process.exit(0);
}

for (const rep of REPS) {
	const count = source.split(rep.from).length - 1;
	if (count !== 1) {
		process.stderr.write(`[privacy-hook] anchor "${rep.name}" khớp ${count} lần, cần đúng 1 — hook đã đổi cấu trúc, dừng.\n`);
		process.exit(2);
	}
}

if (checkOnly) {
	process.stdout.write("[privacy-hook] cần áp patch (chạy lại không có --check)\n");
	process.exit(1);
}

for (const rep of REPS) source = source.replace(rep.from, rep.to);

const tmp = `${file}.pi-setup.tmp.cjs`;
fs.writeFileSync(tmp, source);
try {
	execFileSync(process.execPath, ["--check", tmp], { stdio: "pipe" });
} catch (error) {
	fs.rmSync(tmp, { force: true });
	process.stderr.write(`[privacy-hook] mã sau khi vá không parse được:\n${error.stderr?.toString()}\n`);
	process.exit(2);
}
if (fs.existsSync(`${file}.bak-pi-setup`) === false) fs.copyFileSync(file, `${file}.bak-pi-setup`);
fs.renameSync(tmp, file);
process.stdout.write("[privacy-hook] đã vá privacy-block.cjs (grant APPROVED: tái sử dụng 4h/phiên)\n");
