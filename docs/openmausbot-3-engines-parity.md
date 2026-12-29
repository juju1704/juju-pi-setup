# OpenMausBot 3 engine: pi / claude / omp

Ngày kiểm chứng: 2026-12-29 · OpenMausBot 0.1.224 · pi 1.12.0 · claude 2.1.358 · omp 19.8.16.

## Ma trận parity (bằng chứng)

| Kiểm tra | pi | claude | omp |
| --- | --- | --- | --- |
| Instance available | có (mặc định, mọi bot hiện tại) | có | có |
| Bộ skill chuẩn | 233 skill qua `/api/bots/<id>/skills` (24 `jj-*`, `daily-summary`, `juju-chef`, không `argos-qa`) | 233 symlink trong `~/.claude/skills` (24 `jj-*`, `daily-summary`, `juju-chef`) | `~/.omp/agent/skills` → `~/.claude/skills` (233); `ompAgent` enumerate mirror `piSkillRoots` qua patch |
| Skill mount theo bot | `~/.pi/skills` + `.pi/skills` project | `.claude/skills` | `.omp/skills` |
| MCP native | app-level `jira_dtcvif` (không thêm native để tránh trùng tool) | 8 server: `anymd`, `api-mnd-filesystem`, `gitlab`, `gitnexus`, `jira_dtcvif`, `opencode_console`, `redmine`, `semble` | 6 server native (`anymd`, `api-mnd-filesystem`, `gitlab`, `gitnexus`, `redmine`, `semble`) + app-level `jira_dtcvif` qua ACP; `atlassian` đã gỡ để hết trùng |
| Patch bundle | 27 edit trong `patch-openmausbot-pi-skills.mjs` + 3 patch config/subagents/profile | dùng `features.claudeUserSkills=true` + `claude-skills-link.sh`, `claude-mcp-render.sh` | dùng chung nhánh patch omp trong `patch-openmausbot-pi-skills.mjs` |
| Gate sau update | API skills bot pi (≥20 `jj-*`, `daily-summary`, `juju-chef`) | thư mục skill + MCP native ≥7 | thư mục skill + MCP native ≥6 |

Quyết định MCP: giữ app-level chỉ `jira_dtcvif`; không scope MCP theo bot. Nó tránh trùng tool
cho pi và để 7 backend chia đều giữa native claude/omp và app-level.

## Profile pi tối giản cho lượt bot RPC

- `scripts/pi-bot-profile.mjs` sinh `~/.openmausbot-server/pi-bot-profile.json` (0600):
  `enabled` + 25 file extension từ 20 package agent-essential (bỏ 14 package TUI/observer,
  notify, computer-use, duplicate subagents).
- `scripts/patch-openmausbot-pi-bot-profile.mjs` thêm `--no-extensions` + `-e <file>` vào
  `PI_ARGS` và `piTurnArgs` qua đúng danh sách trong file profile; đọc file mỗi lần spawn nên
  bật/tắt không cần sửa bundle.
- Rollback tức thời: `node scripts/pi-bot-profile.mjs --off` (trả lại đúng 34 package); `--on` bật lại.
- Đo thực tế 5 lần (spawn → `get_state`):
  - baseline (34 package): `10288, 10404, 10510, 10683, 10918` ms, median **10510 ms**
  - profile bot (20 package / 25 file): `2315, 2255, 2282, 2833, 2268` ms, median **2282 ms** (~4,6×)
  - rollback `--off`: `10478, 10483` ms
- `~/.pi/agent/settings.json` vẫn giữ 34 package cho phiên pi gõ tay.
- Pilot trên bot thật (profile đang bật): gọi MCP `gitnexus.list_repos` thành công (36 repo),
  tool `subagent`/`subagent_workflow` có sẵn, cấu hình `codemode.mode:"on"` +
  `defaultTools:["+codemode"]` vẫn nguyên; không lỗi extension sau restart.

## Pipeline tự động

`openmausbot-patches-auto.sh` (systemd `openmausbot-patches.path`/`.service`) chạy toàn bộ
patcher theo thứ tự, sinh lại profile, `node --check`, restart, rồi verify 3 engine. Ngoại lệ:
pipeline tự restart sau update nên không báo trước được; nếu gate fail thì không restart mù.

## Cách chạy lại sau update OpenMausBot

```bash
cd /home/juju/juju-projects/repo/juju-pi-setup
node scripts/pi-bot-profile.mjs
for f in scripts/patch-openmausbot-pi-*.mjs; do node "$f" --check; done
systemctl --user restart openmausbot
curl -s --noproxy '*' http://127.0.0.1:8799/api/health
```
