#!/usr/bin/env bash
set -uo pipefail

newest_node="$(ls -d "$HOME"/.nvm/versions/node/*/bin 2>/dev/null | sort -V | tail -1 || true)"
[ -n "$newest_node" ] && PATH="$newest_node:$PATH"
export PATH

PI_REPO="/home/juju/juju-projects/repo/juju-pi-setup"
MB_REPO="/home/juju/juju-projects/repo/juju-mausbot-setup"
STATE="$HOME/.local/state/upgrade"
LOG="$STATE/mausbot-patches.log"
VERIFY_BOT="5379f52b-b2d5-47d8-899c-8a532fddaeeb"
mkdir -p "$STATE"

log() {
    printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >> "$LOG"
}

exec 9>"$STATE/mausbot.lock"
if ! flock -n 9; then
    log "bỏ qua: tiến trình khác đang giữ lock"
    exit 0
fi

for _ in $(seq 1 60); do
    pgrep -f '[n]pm (i|install).*openmausbot' >/dev/null 2>&1 || break
    sleep 1
done
sleep 2

scripts=(
    "$PI_REPO/scripts/patch-openmausbot-pi-skills.mjs"
    "$PI_REPO/scripts/patch-openmausbot-pi-config.mjs"
    "$PI_REPO/scripts/patch-openmausbot-pi-subagents.mjs"
    "$MB_REPO/scripts/patch-openmausbot-reply-habits.mjs"
    "$MB_REPO/scripts/patch-openmausbot-user-markdown.mjs"
    "$MB_REPO/scripts/patch-openmausbot-assistant-join.mjs"
    "$MB_REPO/scripts/patch-openmausbot-tool-errors.mjs"
    "$MB_REPO/scripts/patch-openmausbot-pi-mcp-path.mjs"
    "$PI_REPO/scripts/pi-setup-patch-core.mjs"
    "$PI_REPO/scripts/patch-openmausbot-pi-bot-profile.mjs"
)

version="$(openmausbot --version 2>/dev/null | tr -d '[:space:]' || true)"
changed=0

node "$PI_REPO/scripts/pi-bot-profile.mjs" >>"$LOG" 2>&1 || log "LỖI sinh pi-bot-profile bản $version"

for script in "${scripts[@]}"; do
    [ -f "$script" ] || continue
    name="$(basename "$script")"
    out="$(node "$script" --check 2>&1 || true)"
    if printf '%s' "$out" | grep -qiE 'problems:|anchor not found|anchor is not unique|not unique'; then
        log "BỎ QUA $name: anchor không khớp bản $version — cần cập nhật patcher"
        continue
    fi
    pending="$(printf '%s\n' "$out" | grep -oE '[0-9]+ pending' | tail -1 | awk '{print $1}')"
    if [ -n "$pending" ] && [ "$pending" -gt 0 ] 2>/dev/null; then
        log "áp lại $name ($pending pending) trên bản $version"
        if node "$script" --install >>"$LOG" 2>&1; then
            changed=1
        else
            log "LỖI áp $name"
        fi
    fi
done

if [ "$changed" = 0 ]; then
    log "bản $version đã đủ patch"
    exit 0
fi

root="$(npm root -g 2>/dev/null || true)"
bad=0
if [ -n "$root" ] && [ -d "$root/openmausbot/dist-server" ]; then
    while IFS= read -r -d '' f; do
        if ! node --check "$f" >>"$LOG" 2>&1; then
            log "LỖI cú pháp: ${f#$root/openmausbot/}"
            bad=1
        fi
    done < <(find "$root/openmausbot/dist-server" -type f -name '*.js' -print0)
fi
if [ "$bad" = 1 ]; then
    log "không restart vì bundle lỗi cú pháp"
    exit 1
fi

log "khởi động lại OpenMausBot để nạp patch"
systemctl --user restart openmausbot >/dev/null 2>&1 || true

url="http://127.0.0.1:8799"
for _ in $(seq 1 60); do
    sleep 1
    if curl -s --noproxy '*' -m 2 "$url/api/health" >/dev/null 2>&1; then
        break
    fi
done

result="$(curl -s --noproxy '*' -m 10 "$url/api/bots/$VERIFY_BOT/skills" 2>/dev/null | python3 -c '
import json,sys
try:
    d=json.load(sys.stdin)
    items=d if isinstance(d,list) else d.get("skills", d.get("items", []))
    names=[(x.get("name") or x.get("id")) if isinstance(x,dict) else x for x in items]
    jj=sum(1 for n in names if str(n).startswith("jj-"))
    sp=[n for n in ("daily-summary","juju-chef") if n in names]
    print("ok" if jj>=20 and len(sp)==2 else "thieu", jj, len(sp), len(names))
except Exception as e:
    print("loi", e)
' 2>/dev/null || echo "loi")"

set -- $result
if [ "${1:-loi}" = "ok" ]; then
    log "xong bản $version: jj=$2 special=$3 total=$4"
    python3 - "$version" <<'PY' || true
import json, os, sys, datetime
p = os.path.expanduser("~/.local/state/upgrade/mausbot.json")
try:
    d = json.load(open(p))
except Exception:
    d = {}
d.update({
    "version": sys.argv[1],
    "previous": sys.argv[1],
    "verify_bot": "5379f52b-b2d5-47d8-899c-8a532fddaeeb",
    "defer_count": "0",
    "upgraded_at": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
})
json.dump(d, open(p, "w"), indent=2)
PY
else
    log "LỖI xác minh skill sau patch bản $version: $result"
    exit 1
fi

for engine_dir in "$HOME/.claude/skills" "$HOME/.omp/agent/skills"; do
    [ -d "$engine_dir" ] || { log "LỖI thiếu thư mục skill engine: $engine_dir"; exit 1; }
    total_engine=$(ls "$engine_dir" 2>/dev/null | wc -l)
    jj_engine=$(ls "$engine_dir" 2>/dev/null | grep -c '^jj-' || true)
    sp_engine=0
    [ -d "$engine_dir/daily-summary" ] && sp_engine=$((sp_engine+1))
    [ -d "$engine_dir/juju-chef" ] && sp_engine=$((sp_engine+1))
    if [ "$jj_engine" -lt 20 ] || [ "$sp_engine" -lt 2 ]; then
        log "LỖI xác minh skill engine $engine_dir: jj=$jj_engine special=$sp_engine total=$total_engine"
        exit 1
    fi
    log "xác minh skill engine $engine_dir: jj=$jj_engine special=$sp_engine total=$total_engine"
done

mcp_omp=$(jq -r '.mcpServers | keys | length' "$HOME/.omp/agent/mcp.json" 2>/dev/null || echo 0)
mcp_claude=$(jq -r '.mcpServers | keys | length' "$HOME/.claude.json" 2>/dev/null || echo 0)
if [ "${mcp_omp:-0}" -lt 6 ] || [ "${mcp_claude:-0}" -lt 7 ]; then
    log "LỖI xác minh MCP native: omp=$mcp_omp claude=$mcp_claude"
    exit 1
fi
log "xác minh MCP native ok: omp=$mcp_omp claude=$mcp_claude"
