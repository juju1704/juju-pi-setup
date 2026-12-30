#!/usr/bin/env bash
# Render MCP wrappers + ~/.claude.json mcpServers for the Claude Code harness.
#
# Source of truth: juju-workspace-setup/mcp/servers.yaml (explicit allowlist below).
# Secrets never enter ~/.claude.json or the registry output: each stdio server
# gets a wrapper in ~/.local/bin/mcp-<name> that sources ~/.config/juju-devops/mcp.env
# at spawn time. gitnexus uses a stdio wrapper over the shared container server
# (docker exec -i gitnexus-server ... mcp), so no bearer token sits in config.
#
# ~/.claude.json is Claude Code's own state file: only the mcpServers key is
# modified, in place via an atomic write; every other key (projects, userID,
# onboarding, feature caches) is preserved. A timestamped backup is written
# before every change.
#
#   claude-mcp-render.sh            # install/refresh wrappers + ~/.claude.json
#   claude-mcp-render.sh --check    # report drift, change nothing; exit 0 khi registry hợp lệ
#   claude-mcp-render.sh --list     # show managed entries and wrappers
set -euo pipefail

MODE="install"
case "${1:-}" in
--check) MODE="check" ;;
--list) MODE="list" ;;
--install | "") MODE="install" ;;
-h | --help)
	sed -n '2,20p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
	exit 0
	;;
*)
	echo "unknown argument: $1" >&2
	exit 2
	;;
esac

exec python3 - "$MODE" <<'PY'
import json
import os
import pwd
import shlex
import shutil
import stat
import sys
import tempfile
import time
from pathlib import Path

import yaml

mode = sys.argv[1]
home = os.path.expanduser("~")
real_home = Path(pwd.getpwuid(os.getuid()).pw_dir).resolve()
allowed_roots = [real_home / "juju-projects" / "repo", real_home]
registry_path = os.environ.get(
    "JUJU_DEV_MCP_REGISTRY",
    os.path.join(real_home, "juju-projects", "repo", "juju-workspace-setup", "mcp", "servers.yaml"),
)


def validate_registry_path(raw):
    """Trust boundary cho JUJU_DEV_MCP_REGISTRY và default: owner/perms/allowlist/symlink."""
    p = Path(os.path.expanduser(raw))
    tmp = Path(os.path.realpath("/tmp"))
    if p.is_symlink():
        target = p.resolve(strict=False)
        if not any(target == r or r in target.parents for r in allowed_roots):
            raise SystemExit(f"registry symlink ngoài allowlist: {p}")
    resolved = p.resolve(strict=False)
    if resolved == tmp or tmp in resolved.parents:
        raise SystemExit(f"registry từ chối /tmp: {p}")
    if not any(resolved == r or r in resolved.parents for r in allowed_roots):
        raise SystemExit(f"registry ngoài allowlist: {p}")
    if not resolved.is_file():
        raise SystemExit(f"registry không tồn tại: {p}")
    st = resolved.lstat()
    if st.st_uid not in (os.getuid(), 0) or st.st_mode & (stat.S_IWGRP | stat.S_IWOTH):
        raise SystemExit(f"registry sai chủ sở hữu hoặc world/group-writable: {p}")
    anchor = max((r for r in allowed_roots if r == resolved or r in resolved.parents), key=lambda r: len(str(r)))
    parent = resolved.parent
    while parent != parent.parent:
        ps = parent.lstat()
        if ps.st_uid not in (os.getuid(), 0) or ps.st_mode & (stat.S_IWGRP | stat.S_IWOTH):
            raise SystemExit(f"registry thư mục không tin cậy: {parent}")
        if parent == anchor:
            break
        parent = parent.parent
    return str(resolved)


registry_path = validate_registry_path(registry_path)
mcp_env = os.path.join(home, ".config", "juju-devops", "mcp.env")
bin_dir = os.path.join(home, ".local", "bin")
claude_json = os.path.join(home, ".claude.json")

ALLOW = ["anymd", "gitlab", "redmine", "semble", "api-mnd-filesystem", "gitnexus"]
ATLASSIAN_WRAPPER = os.path.join(bin_dir, "mcp-atlassian-dtcvif")
TOKEN_DIR = os.path.join(bin_dir, ".mcp-tokens")


def expand(path):
    return os.path.expanduser(str(path))


def load_registry():
    data = yaml.safe_load(open(registry_path, encoding="utf-8"))
    servers = {s["name"]: s for s in data.get("servers", [])}
    override = bool(os.environ.get("JUJU_DEV_MCP_REGISTRY"))
    wanted = sorted(servers) if override else ALLOW
    if not wanted:
        raise SystemExit("registry trống")
    out = []
    for name in wanted:
        if name not in servers:
            raise SystemExit(f"registry missing server: {name}")
        out.append(servers[name])
    return out


def wrapper_content(server):
    name = server["name"]
    inst = server["instances"][0]
    if name == "gitnexus":
        return (
            "#!/bin/sh\n"
            "# Sinh bởi juju-pi-setup/scripts/claude-mcp-render.sh — không sửa tay.\n"
            "# GitNexus chung chạy trong container gitnexus-server; stdio MCP qua docker exec,\n"
            "# không đặt bearer token vào config client.\n"
            "set -eu\n"
            'exec docker exec -i gitnexus-server node /app/gitnexus/dist/cli/index.js mcp "$@"\n'
        )
    args = [*server.get("args", []), *inst.get("args", [])]
    env_literals = {}
    for k, v in (inst.get("env") or {}).items():
        val = str(v)
        prefix = "!printf %s "
        if val.startswith(prefix):
            path = val[len(prefix):].strip().strip('"').replace("$HOME", home)
            val = os.path.expanduser(path)
        env_literals[str(k)] = val
    secrets = {str(k): str(v) for k, v in (inst.get("secrets") or {}).items()}
    lines = [
        "#!/bin/sh",
        "# Sinh bởi juju-pi-setup/scripts/claude-mcp-render.sh — không sửa tay.",
        f"# Nguồn registry: {registry_path} ({name})",
        "set -eu",
        f'ENV_FILE="$HOME/.config/juju-devops/mcp.env"',
        '[ -r "$ENV_FILE" ] || { echo "missing $ENV_FILE" >&2; exit 1; }',
        '. "$ENV_FILE"',
    ]
    for var, ref in secrets.items():
        lines.append(f': "${{MCP_{ref}:?MCP_{ref} missing in mcp.env}}"')
        lines.append(f"{var}=\"$MCP_{ref}\"")
        lines.append(f"export {var}")
    for var, val in env_literals.items():
        lines.append(f"{var}={shlex.quote(val)}")
        lines.append(f"export {var}")
    command = expand(str(server["command"]))
    lines.append("exec " + " ".join(shlex.quote(x) for x in [command, *args]) + ' "$@"')
    return "\n".join(lines) + "\n"


def desired_wrappers():
    out = {}
    for server in load_registry():
        out[f"mcp-{server['name']}"] = wrapper_content(server)
    return out


def desired_entries():
    entries = {}
    for server in load_registry():
        name = server["name"]
        entries[name] = {
            "type": "stdio",
            "command": os.path.join(bin_dir, f"mcp-{name}"),
            "args": [],
            "env": {},
        }
    if not os.environ.get("JUJU_DEV_MCP_REGISTRY") or any(s["name"] == "atlassian" for s in load_registry()):
        entries["jira_dtcvif"] = {
            "type": "stdio",
            "command": ATLASSIAN_WRAPPER,
            "args": [],
            "env": {},
        }
    return entries


def read_claude_json():
    if not os.path.exists(claude_json):
        return {}
    with open(claude_json, encoding="utf-8") as fh:
        return json.load(fh)


def atomic_write(path, text, mode_bits):
    directory = os.path.dirname(path) or "."
    fd, tmp = tempfile.mkstemp(dir=directory, prefix=".claude-json-")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(text)
        os.chmod(tmp, mode_bits)
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


wrappers = desired_wrappers()
entries = desired_entries()
doc = read_claude_json()
current_servers = doc.get("mcpServers") or {}
managed_names = set(entries)
diff_entries = []
for name, entry in entries.items():
    if current_servers.get(name) != entry:
        diff_entries.append(name)

wrapper_diff = []
for filename, content in wrappers.items():
    path = os.path.join(bin_dir, filename)
    try:
        old = open(path, encoding="utf-8").read()
    except OSError:
        old = None
    if old != content or not os.access(path, os.X_OK):
        wrapper_diff.append(filename)

if mode == "list":
    print(f"registry: {registry_path}")
    print(f"wrappers: {len(wrappers)} managed in {bin_dir}")
    for name in sorted(entries):
        print(f"  {name} -> {entries[name]['command']}")
    print("in ~/.claude.json:", sorted(set(current_servers) & managed_names))
    print("unmanaged preserved:", sorted(set(current_servers) - managed_names))
    sys.exit(0)

if mode == "check":
    for w in wrapper_diff:
        print(f"PENDING wrapper {w}")
    for n in diff_entries:
        print(f"PENDING mcpServers {n}")
    print(f"wrappers_pending={len(wrapper_diff)} entries_pending={len(diff_entries)} managed={len(entries)}")
    sys.exit(0)

missing_ref = []
for name, _ in wrappers.items():
    path = os.path.join(bin_dir, name)
    os.makedirs(bin_dir, exist_ok=True)
    old = None
    try:
        old = open(path, encoding="utf-8").read()
    except OSError:
        pass
    if old != wrappers[name] or not os.access(path, os.X_OK):
        fd, tmp = tempfile.mkstemp(dir=bin_dir, prefix=f".{name}-")
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(wrappers[name])
        os.chmod(tmp, 0o755)
        os.replace(tmp, path)

if not os.path.isfile(ATLASSIAN_WRAPPER) or not os.access(ATLASSIAN_WRAPPER, os.X_OK):
    missing_ref.append(ATLASSIAN_WRAPPER)
if not os.path.isfile(mcp_env):
    missing_ref.append(mcp_env)
for m in missing_ref:
    print(f"WARN missing prerequisite: {m}", file=sys.stderr)

if diff_entries:
    backup = claude_json + ".bak." + time.strftime("%Y%m%d-%H%M%S")
    if os.path.exists(claude_json):
        shutil.copy2(claude_json, backup)
        os.chmod(backup, 0o600)
        print(f"backup: {backup}")
        mode_bits = os.stat(claude_json).st_mode & 0o777
    else:
        mode_bits = 0o600
    new_servers = dict(current_servers)
    for name, entry in entries.items():
        new_servers[name] = entry
    doc["mcpServers"] = new_servers
    text = json.dumps(doc, indent=2, ensure_ascii=False) + "\n"
    atomic_write(claude_json, text, mode_bits)
    print(f"updated ~/.claude.json mcpServers: {len(diff_entries)} changed, {len(managed_names)} managed, {len(new_servers) - len(managed_names)} preserved")
else:
    print("~/.claude.json mcpServers already up to date")
print(f"wrappers written/checked: {len(wrappers)}")
PY
