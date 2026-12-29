#!/usr/bin/env bash
# Symlink farm ~/.claude/skills from the skill roots pi agent actually reads.
#
# Roots are discovered at runtime in pi's own order:
#   ~/.pi/agent/skills
#   ~/.agents/skills
#   skills[] entries in ~/.pi/agent/settings.json
#   */skills and @scope/*/skills inside ~/.pi/agent/npm/node_modules
#
# Each skill is a symlink to its source folder (never a copy). Re-running is
# idempotent; stale/broken symlinks are removed; real directories in the farm
# that are not managed symlinks are left alone with a warning. When two roots
# provide the same name, the first root wins and a warning is printed.
#
#   claude-skills-link.sh            # create/refresh farm
#   claude-skills-link.sh --check    # report drift, change nothing; exit 1 if pending
#   claude-skills-link.sh --list     # list skills in farm with source + hash
set -euo pipefail

MODE="install"
case "${1:-}" in
--check) MODE="check" ;;
--list) MODE="list" ;;
--install | "") MODE="install" ;;
-h | --help)
	sed -n '2,18p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
	exit 0
	;;
*)
	echo "unknown argument: $1" >&2
	exit 2
	;;
esac

exec python3 - "$MODE" <<'PY'
import hashlib
import json
import os
import re
import sys

mode = sys.argv[1]
home = os.path.expanduser("~")
pi_home = os.environ.get("PI_CODING_AGENT_DIR") or os.path.join(home, ".pi", "agent")
claude_home = os.environ.get("CLAUDE_CONFIG_DIR") or os.path.join(home, ".claude")
farm = os.path.join(claude_home, "skills")
SKILL_NAME = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")


def discover_roots():
    roots = [os.path.join(pi_home, "skills"), os.path.join(home, ".agents", "skills")]
    settings = os.path.join(pi_home, "settings.json")
    try:
        raw = json.load(open(settings, encoding="utf-8"))
        lst = raw.get("skills") if isinstance(raw, dict) else None
        if isinstance(lst, list):
            dirs = lst
        elif isinstance(lst, dict):
            dirs = lst.get("paths") or lst.get("directories") or []
        else:
            dirs = []
        for d in dirs:
            if isinstance(d, str) and d.strip():
                roots.append(d if os.path.isabs(d) else os.path.join(pi_home, d))
    except (OSError, ValueError):
        pass
    packages = os.path.join(pi_home, "npm", "node_modules")
    try:
        for entry in sorted(os.listdir(packages)):
            if entry.startswith("@"):
                scope = os.path.join(packages, entry)
                try:
                    for inner in sorted(os.listdir(scope)):
                        roots.append(os.path.join(scope, inner, "skills"))
                except OSError:
                    pass
            else:
                roots.append(os.path.join(packages, entry, "skills"))
    except OSError:
        pass
    seen = set()
    out = []
    for r in roots:
        real = os.path.realpath(r)
        if os.path.isdir(r) and real not in seen:
            seen.add(real)
            out.append(r)
    return out


def sha256_skill(folder):
    path = os.path.join(folder, "SKILL.md")
    try:
        with open(path, "rb") as fh:
            return hashlib.sha256(fh.read()).hexdigest()
    except OSError:
        return None


def scan():
    wanted = {}
    collisions = []
    for root in discover_roots():
        try:
            names = sorted(os.listdir(root))
        except OSError:
            continue
        for name in names:
            if not SKILL_NAME.match(name):
                continue
            folder = os.path.join(root, name)
            if not os.path.isdir(folder):
                continue
            if not os.path.isfile(os.path.join(folder, "SKILL.md")):
                continue
            if name in wanted:
                collisions.append((name, wanted[name], folder))
                continue
            wanted[name] = folder
    return wanted, collisions


def current_links():
    out = {}
    try:
        for name in os.listdir(farm):
            path = os.path.join(farm, name)
            if os.path.islink(path):
                out[name] = path
    except OSError:
        pass
    return out


wanted, collisions = scan()
if mode == "list":
    if not os.path.isdir(farm):
        print(f"farm missing: {farm}", file=sys.stderr)
        sys.exit(1)
    for name in sorted(os.listdir(farm)):
        path = os.path.join(farm, name)
        target = os.path.realpath(path)
        h = sha256_skill(target)
        print(f"{name}  {h[:12] if h else 'NO-SKILL'}  -> {target}")
    sys.exit(0)

for name, first, second in collisions:
    print(f"WARN collision: {name} kept from {first.replace(home, '~')}, skipped {second.replace(home, '~')}", file=sys.stderr)

existing = current_links()
pending = []
for name, source in sorted(wanted.items()):
    link = os.path.join(farm, name)
    if os.path.islink(link):
        try:
            if os.path.realpath(link) == os.path.realpath(source) and os.path.exists(link):
                continue
        except OSError:
            pass
        pending.append((name, source, link, "relink"))
    elif os.path.lexists(link):
        print(f"WARN not a symlink (left untouched): {link.replace(home, '~')}", file=sys.stderr)
    else:
        pending.append((name, source, link, "link"))
stale = [
    (name, path, "unlink")
    for name, path in sorted(existing.items())
    if name not in wanted or not os.path.exists(path)
]

if mode == "check":
    for name, source, link, _ in pending:
        print(f"PENDING {name} -> {source.replace(home, '~')}")
    for name, path, _ in stale:
        print(f"STALE {name} {path.replace(home, '~')}")
    print(f"farm={farm} wanted={len(wanted)} links={len(existing)} pending={len(pending)} stale={len(stale)}")
    sys.exit(1 if pending or stale else 0)

os.makedirs(farm, exist_ok=True)
for name, path, _ in stale:
    try:
        os.unlink(path)
    except OSError:
        pass
for name, source, link, action in pending:
    if os.path.islink(link):
        try:
            os.unlink(link)
        except OSError:
            pass
    os.symlink(source, link)
print(f"farm={farm} skills={len(wanted)} linked={len(pending)} removed={len(stale)} collisions={len(collisions)}")
PY
