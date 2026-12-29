#!/usr/bin/env bash
# <summary>
# Re-applies the third-party extension patches whenever a pi update has
# overwritten them (existing units: pi-setup-patch-extensions.service).
# Cheap: runs --check first and only invokes the patcher when something is
# missing, so calling it every 5 minutes costs ~0.1s of node startup.
# Exit 0 with no output when every patch is already in place.
# </summary>
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# systemd user manager does not load ~/.bashrc; node comes from nvm here.
newest_node="$(ls -d "$HOME"/.nvm/versions/node/*/bin 2>/dev/null | sort -V | tail -1 || true)"
[ -n "$newest_node" ] && PATH="$newest_node:$PATH"
export PATH

if ! out="$(node "$HERE/pi-setup-patch-extensions.mjs" --check 2>&1)"; then
	printf '%s [auto guard] patch missing, re-applying:\n%s\n' "$(date -Is)" "$out"
	node "$HERE/pi-setup-patch-extensions.mjs"
fi

if ! skills_out="$(bash "$HERE/claude-skills-link.sh" --check 2>&1)"; then
	printf '%s [auto guard] claude skills farm drift, relinking:\n%s\n' "$(date -Is)" "$skills_out"
	bash "$HERE/claude-skills-link.sh"
fi
