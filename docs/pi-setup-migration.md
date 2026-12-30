# Migrate setup pi sang máy mới

Snapshot của một Linux headless dev server (pi `1.6.1`, Node `24`). Mục tiêu: dựng lại
**toàn bộ 35 extension + config** mà không copy cache, secret hay state theo máy.

## Chạy nhanh

```bash
npm i -g @earendil-works/pi-coding-agent
git clone https://github.com/juju1704/juju-pi-setup.git && cd juju-pi-setup
./scripts/pi-setup-restore.sh --from-config config --scratch --install --verify  # diễn tập
./scripts/pi-setup-restore.sh --install --verify                                 # thật
```

Rồi login lại provider (`auth.json` không nằm trong repo):

```bash
pi auth check --provider opencode
# trong pi: /login cho từng provider

# LiteLLM: lưu thẳng key vào auth.json (mode 600) — không cần export env
pi auth login litellm --api-key
```

`auth.json` là nguồn credential duy nhất cho cả pi lẫn fleet bot Orca (daemon Orca
không thừa hưởng env của shell). Script `config/bin/sync-litellm-models.sh` cũng lấy key
từ `pi auth print-api-key --provider litellm` khi `LITELLM_API_KEY` không có trong env.

## Copy gì / không copy gì

| Mục | Copy? | Ghi chú |
|---|---|---|
| `settings.json` | ✅ | manifest packages → pi tự cài lại |
| `APPEND_SYSTEM.md` | ✅ | system prompt bổ sung |
| `models-store.json` | ✅ | đỡ chờ refresh catalog model |
| `models.json` | ✅ | provider tự khai (omniroute/…); key ghi dạng `"$ENV_VAR"`, pi phân giải từ env rồi tới `auth.json` |
| `bin/` | ✅ | script tự viết (`sync-omniroute-models.sh`); `bin/fd` bị `--exclude` (binary theo kiến trúc máy) |
| `advisor.json` | ✅ | config pi-advisor-flow (gốc config dir) |
| `model-fallback/config.json` | ✅ | chỉ config, không lấy `state.json` (state theo máy) |
| `extensions/` | ✅ | extension local viết tay + statusline config |
| `extensions/sandbox.json` | ✅ | cấu hình sandbox toàn cục của `auto-permission-system` |
| `extensions/sandbox.trust.json` | ✅ | hash theo path tuyệt đối của máy — chỉ có hiệu lực khi path + nội dung `.pi/sandbox.json` trùng; khác là phải duyệt lại |
| `decision-router.sh` | ✅ | env cho child agent của `pi-decision-router`; `~/.bashrc` phải `source` |
| `~/.pi-lens/config.json` | ✅ | qua `external-configs.txt` (ngoài config dir) |
| `mcp-adapter.json` | ❌ | chứa bearer token của server MCP (GitNexus…) → dựng lại bằng script, xem [MCP: server GitNexus chung](#mcp-server-gitnexus-chung) |
| `mcp.json` | ❌ | phải rỗng (`{"mcpServers": {}}`); server toàn cục do juju-devops render ra `~/.config/mcp/mcp.json` — xem [MCP: server toàn cục từ juju-devops](#mcp-server-toàn-cục-từ-juju-devops) |
| `auth.json` | ❌ | credential → `/login` lại |
| `npm/` | ❌ | ~300 MB, pi tự cài |
| `sessions/`, `missions/` | ❌ | lịch sử/state (opt-in `--sessions`/`--missions`) |
| `memory/`, `skills/` | ❌ | state theo máy (opt-in `--memory`/`--skills`) |
| `extensions/orca-*.ts`, `agentkit-*/` | ❌ | Orca/AgentKit tự sinh lại |
| `~/.unipi/config/notify/config.json` | ❌ | chứa token Gotify/Telegram → set lại bằng `/unipi:notify-*` |
| `~/.multix/.env` | ❌ | credential pi-multix → tạo lại |
| `~/.local/share/opencode-console/` | ❌ | credential OpenCode Console + `pi-extension.js` → `npx @opencode/console setup pi` |
| skill pack ngoài (`reverse-skill`) | ❌ | repo riêng, đăng ký bằng symlink chứ không qua `settings.json` → clone lại bằng `scripts/install-reverse-skill.sh` (xem [`skill-packs.md`](skill-packs.md)) |

## MCP: server GitNexus chung

`~/.pi/agent/mcp-adapter.json` **không** được mirror vào repo này vì nó chứa bearer
token. Trên máy chạy GitNexus server nội bộ, entry cần có dạng streamable HTTP —
không phải `command: gitnexus` stdio, vì mỗi phiên/agent sẽ spawn một process giữ
một bản index riêng trong RAM:

```json
"gitnexus": {
  "url": "http://127.0.0.1:4747/api/mcp",
  "headers": { "Authorization": "Bearer <GITNEXUS_MCP_AUTH_TOKEN>" },
  "description": "GitNexus code intelligence (server nội bộ)",
  "lifecycle": "lazy-keep-alive"
}
```

Ghi/gỡ entry bằng script của repo GitNexus (token lấy từ container đang chạy, không
in ra):

```bash
~/juju-projects/repo/juju-git-nexus-setup/scripts/gitnexus-agent-mcp.sh --pi
~/juju-projects/repo/juju-git-nexus-setup/scripts/gitnexus-agent-mcp.sh --pi --remove
~/juju-projects/repo/juju-git-nexus-setup/scripts/gitnexus-agent-mcp.sh --check
```

Config chỉ đọc lúc khởi động: sau khi thêm phải `/reload` hoặc mở phiên mới, rồi
`mcp({})` để xác nhận. Kiểm tra ngoài agent:

```bash
cd ~/.pi/agent && node -e "require('child_process').spawnSync(process.execPath,[require('path').join(process.cwd(),'npm','node_modules','pi-mcp-adapter','cli.js'),'doctor'],{stdio:'inherit'})" | grep gitnexus
# kỳ vọng: gitnexus: ok, N tools
```

## MCP: server toàn cục từ juju-workspace-setup

Các server MCP toàn cục (`gitlab`, `redmine`, `atlassian`, `semble`, `anymd`, `dbhub`
theo project) **không** nằm trong repo này — nguồn khai báo duy nhất là
`repo/juju-workspace-setup/mcp/servers.yaml`, giá trị bí mật nằm trong `ak secrets` (backend
file). Chuỗi release (mọi script ở `$JUJU_WORKSPACE_SETUP`, mặc định
`~/juju-projects/repo/juju-workspace-setup`):

```text
ak secrets (vault)
  → $JUJU_WORKSPACE_SETUP/tools/make-mcp-bundle.sh   → ~/.config/juju-devops/mcp.akv   (passphrase 1 lần)
  → $JUJU_WORKSPACE_SETUP/tools/dump-mcp-env.sh      → ~/.config/juju-devops/mcp.env   (dotenv 'value', 600)
  → $JUJU_WORKSPACE_SETUP/tools/render-mcp.sh        → ~/.config/mcp/mcp.json          (env dạng !command source mcp.env)
                                                     → ~/.config/glab-cli/config.yml   (token literal, phải sạch nháy)
```

Override compat `JUJU_DEV_MCP_REGISTRY` được giữ nhưng phải qua trust boundary
(chủ sở hữu, không world/group-writable, không `/tmp`, allowlist gốc); secret runtime
`~/.config/juju-devops/*` giữ nguyên. Sign-off Redmine TLS: item 39 / event `e263`
(`REDMINE_DANGEROUSLY_ACCEPT_INVALID_CERTS: "1"` giữ nguyên).

- `~/.pi/agent/mcp.json` phải **rỗng** (`{"mcpServers": {}}`) — adapter đọc song song
  file đó với `~/.config/mcp/mcp.json`; entry trùng tên sẽ merge và drift.
- MCP đọc token qua `!command` (bash source `mcp.env` nên tự lột nháy dotenv); glab
  đọc token literal do renderer ghi — vì vậy `Bundles.value()` trong `render_mcp.py`
  phải lột nháy trước khi ghi. Bug thiếu bước này (sửa 2026-12-15) làm glab 401 trong
  khi MCP vẫn ok, vì hai đường đọc token khác nhau.
- Rotate token (vd `GITLAB_VIETINFO_PAT`): theo mục "Rotate secret" trong
  `repo/juju-devops/docs/mcp-runbook.md` — `ak secrets set <REF> --force --backend file`
  → `make-mcp-bundle.sh` → `dump-mcp-env.sh` → `render-mcp.sh` → `check-mcp-refs.py`
  → `pi-mcp-adapter doctor`. Ref GitLab phải render lại để cập nhật cả glab, và
  `git credential approve` PAT mới cho fetch/push.
- Adapter giữ env từ lúc phiên khởi động: sau khi rotate phải `/reload` hoặc mở phiên
  mới, nếu không server MCP vẫn chạy với token cũ.
- Tool MCP expose dạng `mcp__<server>__<tool>` (hai gạch dưới, vd
  `mcp__gitlab__whoami`); skill nào còn ghi tên một gạch dưới (`mcp__gitlab_whoami`)
  là tên cũ, phải sửa.
- GitHub hiện **chưa** có MCP server trong `servers.yaml` — thao tác GitHub dùng `gh`
  CLI; muốn qua MCP thì thêm entry + ref vào registry rồi render.

## Sandbox & quyền ghi (auto-permission-system)

Extension `auto-permission-system` (7.3.0) chạy bash trong sandbox OS (bwrap) và chặn
read/write theo `~/.pi/agent/extensions/sandbox.json` — bản trong repo là
`config/extensions/sandbox.json`. Ba lệnh trong phiên: `/security` (trạng thái + audit),
`/sandbox` (xem/duyệt cấu hình), `/permission-mode` (đổi mức cho phép).

- `filesystem.allowWrite` mặc định `[".", "/tmp"]` — dấu `.` là **project đang mở**. Phiên mở
  ở repo docs mà build/ghi code ở repo khác sẽ fail `Read-only file system`; xử lý bằng
  `/permission-mode`, hoặc mở phiên ở đúng repo cần ghi.
- `<project>/.pi/sandbox.json` (gitignored) merge đè cấu hình global để thêm ngoại lệ
  `allowRead`/`allowWrite` riêng project.
- `~/.pi/agent/extensions/sandbox.trust.json` lưu `{path tuyệt đối của .pi/sandbox.json: sha256}`.
  Sửa file project là hash đổi, phải duyệt lại. Snapshot có giữ file này; trên máy mới nó chỉ có
  tác dụng khi path tuyệt đối và nội dung `.pi/sandbox.json` trùng hash.
- Chặn cứng ghi: `~/.ssh`, `~/.gnupg`, `~/.pi/agent/auth.json`. Hỏi lại (`askWrite`) với
  `.env*`, khóa riêng, `mcp.json`, `settings.json`, `~/.bashrc`, `~/.local/bin`, …
- Audit log và quét secret nằm sau `/security`; đừng nới allowlist global cho nhanh — thêm
  ngoại lệ vào `.pi/sandbox.json` của project.

## Decision router (pi-decision-router)

Extension `pi-decision-router` (0.3.16) tự trả lời câu hỏi routine của agent bằng một child
`pi --print --no-tools --no-extensions` thay vì treo chờ người. Child không load extension
nên **không có fallback model** — phải chọn đúng một cặp provider/model.

- Env: `config/decision-router.sh`, được `~/.bashrc` source một dòng (thêm 2026-12-14).
  Mặc định `opencode-go/deepseek-v4.1-flash`; muốn đi qua gateway thì đổi sang
  `daohp/opencode-go/deepseek-v4.1-flash` (dòng comment sẵn trong file).
- **Terminal tương tác: OFF mặc định** (`export PI_DECISION_ROUTER_ENABLED=0` trong file trên).
  Theo `docs/security.md` của package: `pi-decision-router` là extension cho unattended run;
  khi ON nó shim `ctx.ui.select` để child agent tự trả lời, nên **chặn selector của
  `/permission-mode` và các prompt xác nhận khác** (xem audit `ctx.ui.select`). Muốn bật
  router cho một lệnh terminal: `PI_DECISION_ROUTER_ENABLED=1 pi`.
- Unattended (systemd `openmausbot` không source `~/.bashrc`) vẫn ON mặc định của package.
  Env explicit thắng persisted state theo project (`~/.pi/agent/pi-decision-router/state.json`).
- Env chỉ được đọc lúc tiến trình `pi` khởi động: terminal/phiên đã mở trước khi sửa file vẫn ON.
  Phải thoát hẳn `pi` rồi chạy lại (không `/clear` hay `/reload`), hoặc `/decision-router-toggle`
  để OFF ngay trong phiên; kiểm shell mới bằng `bash -ic 'echo $PI_DECISION_ROUTER_ENABLED'` → `0`.
- Audit JSONL: `~/.pi/agent/pi-decision-router/audit.jsonl`; xem bằng `/decision-router-log`.
- Timeout 45s (`PI_DECISION_ROUTER_TIMEOUT_MS`); auto-compaction giữ ON.
- Máy mới: source env trong `~/.bashrc`, kiểm `/decision-router-status` phải báo OFF ở terminal;
  thiếu credential của provider đã chọn thì router không trả lời được và agent quay lại hỏi người.

## Sau restore — checklist

1. `pi auth check --provider <từng provider>` + `/login`.
2. `npm i -g @tobilu/qmd` nếu dùng `pi-memory` semantic search.
3. `/unipi:notify-set-gotify`, `/unipi:notify-set-tg`, `/unipi:notify-settings` nếu cần notify.
4. Tạo `~/.multix/.env` nếu dùng `pi-multix`.
5. Terminal trỏ **Nerd Font Mono** cho icon của `pi-fast-tui` — hoặc đổi
   `/fast-tui` → Appearance → Icons sang `unicode`/`ascii`.
6. Sau mỗi `pi update`: `node scripts/pi-setup-patch-extensions.mjs` (vá stale-ctx
   của pi-footer và auto-permission-system `/permission-mode`; goal-x 0.32.x+ đã
   fix upstream nên script tự nhận diện; riêng `node-notifier` phải vá lại mỗi lần
   `pi update --extensions` vì `@pi-unipi/notify` kéo `node-notifier@^12` ESM-only),
   `node scripts/pi-setup-patch-core.mjs --install` (bash probe exit 1 + guard NOTE
   block non-error; chạy lại sau mỗi lần cập nhật release Pi) và
   `node scripts/pi-farm-pp-tmux-sync.mjs` (sinh lại bản copy `pp-tmux`, tool
   `todo` của pi-farm đã đổi thành `pp_todo` để không trùng `@99percentpeople/pi-todo`).
   Timer `pi-setup-patch-extensions.timer` (mẫu ở `systemd/`) tự chạy `--check` mỗi 5 phút
   và vá lại extension khi thiếu; `pi-pkg-update-guard` trong launcher `~/.pi/agent/bin/pi`
   bảo vệ các lượt pi khỏi race với `pi update` (kiểm `--check`, nếu launcher bị ghi đè thì
   `--install`).
7. Sau khi cài lại AgentKit: `node scripts/pi-setup-patch-privacy-hook.mjs` (giữ grant
   `APPROVED:` dùng lại 4h/phiên).
8. Headless server: `pi-browser-use` **không** nằm trong manifest — duyệt web dùng
   `pi-smart-fetch`/`pi-web-access`. `@injaneity/pi-computer-use` có trong manifest nhưng
   cần desktop/GUI để dùng. Muốn browser tool thật: cài `google-chrome-stable` rồi thêm lại
   `npm:pi-browser-use` vào `settings.json`.
9. OpenCode Console: `npx @opencode/console setup pi` (login device flow rồi nó ghi lại
   entry extension theo `$HOME` mới + set `defaultProvider: opencode`). `config/settings.json`
   trong repo mang path tuyệt đối `/home/juju/...` → không dùng Console thì xoá dòng đó khỏi
   `extensions[]`. Kiểm tra: `npx @opencode/console status`.
   Credential của `opencode-go` do extension Console cấp (OAuth trong
   `~/.local/share/opencode-console/credential.json`), **không** nằm ở
   `~/.pi/agent/auth.json` → `pi auth check --provider opencode-go` trả `not_ready` là
   bình thường, đừng nhập API key tay. Token hết hạn thì chạy lại `setup pi`.
10. `codemode` bật sẵn qua `"defaultTools": ["+codemode"]` trong `settings.json` — không
   cần cài gì thêm, và `models.classify()`/`generateImages()` dùng credential của
   provider đang login. omp không có codemode; tương đương bên đó là tool `eval`.
11. Skill pack ngoài: `./scripts/install-reverse-skill.sh` (clone + symlink vào
   `juju-agent-skills/skills` và `~/.claude/skills`, idempotent). Không cần sửa
   `settings.json`. Toolchain của pack **không** tự cài — xem [`skill-packs.md`](skill-packs.md).
12. Cài timer auto-vá extension (mẫu `systemd/pi-setup-patch-extensions.{service,timer}`)
   và kiểm launcher guard: `node scripts/pi-pkg-update-guard.mjs --check`.

## Troubleshooting

| Triệu chứng | Nguyên nhân | Cách sửa |
|---|---|---|
| `pi` không tồn tại | pi cài global **theo version Node**; đổi nvm/fnm mất lệnh | `npm i -g @earendil-works/pi-coding-agent` lại |
| `builtin:mcp` extension issue | built-in `mcp` và `pi-mcp-adapter` cùng đăng ký `/mcp` | `settings.json` đã có `"extensions": ["-builtin:mcp"]` — đừng xoá |
| MCP GitLab / `glab` trả 401 `Token was revoked` | PAT trong vault đã bị revoke | rotate theo runbook juju-devops (vault → bundle → dump → render), rồi `/reload` pi |
| `glab api user` 401 nhưng MCP GitLab vẫn ok | renderer ghi token kèm nháy dotenv vào config glab | bản vá `Bundles.value()` trong `render_mcp.py` (juju-devops, 2026-12-15); chạy lại `render-mcp.sh` |
| Đã rotate token nhưng MCP vẫn dùng token cũ | adapter giữ env từ lúc phiên khởi động | `/reload` hoặc mở phiên mới |
| Extension issue về peerDependencies của pi-smart-fetch | package khai báo host dep trong `dependencies` (upstream bug, đã vá local) | vá lại sau `npm reinstall`: chuyển `@earendil-works/pi-tui`, `@sinclair/typebox` sang `peerDependencies: "*"` |
| `/reload` giết pi với "extension ctx is stale" | pi-footer chưa vá | `node scripts/pi-setup-patch-extensions.mjs` |
| `Extension 'command:permission-mode' error: This extension ctx is stale…` sau `/reload` / khi selector còn mở | `auto-permission-system` chưa vá; `pickMode` resume sau `await` bằng ctx cũ | `node scripts/pi-setup-patch-extensions.mjs` (chạy ngoài sandbox pi), rồi restart pi |
| `Failed to load extension … node-notifier/index.js … valid "main" entry` | `node-notifier` 12.x là ESM-only (không có `main`) → resolver kiểu cũ của pi/jiti không resolve được, `@pi-unipi/notify` chết | `node scripts/pi-setup-patch-extensions.mjs` (thêm `"main"` vào `package.json` của dependency); chạy lại sau mỗi `pi update --extensions` |
| `Failed to load extension … Tool "todo" conflicts with …pi-todo/index.min.js` | pi-farm 0.86.12 đăng ký tool `todo` trùng `@99percentpeople/pi-todo`; pi coi trùng tên là fatal và bỏ load cả extension `pp-tmux` | `node scripts/pi-farm-pp-tmux-sync.mjs` (sinh bản copy `pp_todo`), đảm bảo settings có `{ "source": "npm:pi-farm", "extensions": [] }`, rồi `/reload`; chạy lại sau mỗi `pi update pi-farm` |
| `pi process exited before replying` + `Failed to load extension … pi-farm-pp-tmux.js: Cannot find module '../npm/node_modules/pi-farm/src/panel.js'` | `pi update/install/remove` đang ghi đè `~/.pi/agent/npm`; turn MausBot spawn đúng lúc đó thấy `pi-farm/src/panel.js` tạm thiếu (hoặc extension static-import file đang bị thay) | `node scripts/pi-pkg-update-guard.mjs --install` (update giữ flock độc quyền + notify bot đang working; turn khác chờ), `node scripts/pi-farm-pp-tmux-sync.mjs` (nạp lười, thiếu pi-farm không giết pi) |
| Icon statusline thành ◆/✦/`?` | terminal không dùng Nerd Font | cài Nerd Font **Mono** hoặc đổi `iconMode` |
| `advisor.json` warning "unrecognized keys" | key sai chính tả bị nuốt lặng | `node scripts/pi-setup-verify-advisor.mjs --live` |
| Warning PILENS_CFG_0003/0001 trong repo | file config trùng basename reserved của pi-lens | đừng đặt `pi-lens.json`/`pi-lsp.json`/`.pi-lens.json` trong config/ |
| Build báo `Read-only file system` khi ghi `obj/`/`bin/` | phiên đang mở ở project khác; `allowWrite` chỉ có project hiện tại + `/tmp` | mở phiên ở repo cần build hoặc đổi `/permission-mode` |
| MSBuild `Unable to find the specified file` khi tạo temp | `TMPDIR` trỏ thư mục không tồn tại (vd `/tmp/claude` sau reboot) | `mkdir -p "$TMPDIR"` hoặc chạy lệnh với `TMPDIR=/tmp` |
| Sửa `.pi/sandbox.json` nhưng policy không đổi | hash trong `sandbox.trust.json` vẫn là bản cũ | duyệt lại bằng `/sandbox` |

## Xác minh (đo trên máy này, 2026-10-21)

| Check | Kết quả |
|---|---|
| Scratch restore `--install --verify` | ✅ 27/27, cài 90s, module dirs 0 → 291 |
| Bundle `backups/pi-setup-portable.tar.gz` | ✅ 13 file, không orca/agentkit, sha256 `447498b7…` |
| Secret scan | ✅ sạch |
| `--config-dir` mirror + `.pi-setup-exclude` | ✅ loại 100 file |
