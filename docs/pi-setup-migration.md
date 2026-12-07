# Migrate setup pi sang máy mới

Snapshot của một Linux headless dev server (pi `1.6.1`, Node `24`). Mục tiêu: dựng lại
**toàn bộ 27 extension + config** mà không copy cache, secret hay state theo máy.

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
| `~/.pi-lens/config.json` | ✅ | qua `external-configs.txt` (ngoài config dir) |
| `auth.json` | ❌ | credential → `/login` lại |
| `npm/` | ❌ | ~300 MB, pi tự cài |
| `sessions/`, `missions/` | ❌ | lịch sử/state (opt-in `--sessions`/`--missions`) |
| `memory/`, `skills/` | ❌ | state theo máy (opt-in `--memory`/`--skills`) |
| `extensions/orca-*.ts`, `agentkit-*/`, `devin/` | ❌ | Orca/AgentKit tự sinh lại; `extensions/devin/` là copy tay của pi-devin-local — đã bỏ, `@buyong/pi-devin` (npm) lo phần này |
| `~/.unipi/config/notify/config.json` | ❌ | chứa token Gotify/Telegram → set lại bằng `/unipi:notify-*` |
| `~/.multix/.env` | ❌ | credential pi-multix → tạo lại |
| `~/.pi/devin-acp/settings.json` | ❌ | leftover của `@tian.zuo/pi-devin-acp` đã gỡ — không còn package nào đọc, xoá hẳn được |
| `~/.local/share/devin/credentials.toml` | ❌ | `windsurf_api_key` của Devin local → `devin auth login` |
| `~/.config/devin/` | ❌ | `org_id`, theme, hooks Orca tự chèn → `devin setup` / tự sinh |
| `~/.local/share/opencode-console/` | ❌ | credential OpenCode Console + `pi-extension.js` → `npx @opencode/console setup pi` |
| skill pack ngoài (`reverse-skill`) | ❌ | repo riêng, đăng ký bằng symlink chứ không qua `settings.json` → clone lại bằng `scripts/install-reverse-skill.sh` (xem [`skill-packs.md`](skill-packs.md)) |

## Sau restore — checklist

1. `pi auth check --provider <từng provider>` + `/login`.
2. `npm i -g @tobilu/qmd` nếu dùng `pi-memory` semantic search.
3. `/unipi:notify-set-gotify`, `/unipi:notify-set-tg`, `/unipi:notify-settings` nếu cần notify.
4. Tạo `~/.multix/.env` nếu dùng `pi-multix`.
5. Terminal trỏ **Nerd Font Mono** (statusline `iconMode: "nerd"`) — hoặc đổi
   `iconMode` sang `emoji`/`text` trong `extensions/pi-footer.json`.
6. Sau mỗi `pi update`: `node scripts/pi-setup-patch-extensions.mjs` (vá stale-ctx
   của pi-footer; goal-x 0.32.x đã
   fix upstream nên script tự nhận diện; riêng `node-notifier` phải vá lại mỗi lần
   `pi update --extensions` vì `@pi-unipi/notify` kéo `node-notifier@^12` ESM-only) và
   `node scripts/pi-farm-pp-tmux-sync.mjs` (sinh lại bản copy `pp-tmux`, tool
   `todo` của pi-farm đã đổi thành `pp_todo` để không trùng `@99percentpeople/pi-todo`).
7. Headless server: `pi-browser-use` + `pi-computer-use` **không** nằm trong manifest —
   duyệt web dùng `pi-smart-fetch`/`pi-web-access`. Muốn browser tool thật: cài
   `google-chrome-stable` rồi thêm lại `npm:pi-browser-use` vào `settings.json`.
8. Devin: `@buyong/pi-devin` không cần Devin CLI — trong pi chạy `/login` → Sign in
   with an account → **Devin** (OAuth browser/manual code), rồi `/model` chọn entry
   suffix `[devin]`. Devin CLI chỉ còn cần nếu Orca dùng.
9. OpenCode Console: `npx @opencode/console setup pi` (login device flow rồi nó ghi lại
   entry extension theo `$HOME` mới + set `defaultProvider: opencode`). `config/settings.json`
   trong repo mang path tuyệt đối `/home/juju/...` → không dùng Console thì xoá dòng đó khỏi
   `extensions[]`. Kiểm tra: `npx @opencode/console status`.
10. Devin local: cài CLI bằng installer của Devin (`curl -fsSL https://cli.devin.ai/install.sh | bash`)
   → `devin auth login` → trong pi `/login devin`, `/model devin/<family>`. Catalog lấy sống
   từ `devin models list`, không nằm trong backup.
11. `codemode` bật sẵn qua `"defaultTools": ["+codemode"]` trong `settings.json` — không
   cần cài gì thêm, và `models.classify()`/`generateImages()` dùng credential của
   provider đang login. omp không có codemode; tương đương bên đó là tool `eval`.
12. Skill pack ngoài: `./scripts/install-reverse-skill.sh` (clone + symlink vào
   `juju-agent-skills/skills` và `~/.claude/skills`, idempotent). Không cần sửa
   `settings.json`. Toolchain của pack **không** tự cài — xem [`skill-packs.md`](skill-packs.md).

## Troubleshooting

| Triệu chứng | Nguyên nhân | Cách sửa |
|---|---|---|
| `pi` không tồn tại | pi cài global **theo version Node**; đổi nvm/fnm mất lệnh | `npm i -g @earendil-works/pi-coding-agent` lại |
| `builtin:mcp` extension issue | built-in `mcp` và `pi-mcp-adapter` cùng đăng ký `/mcp` | `settings.json` đã có `"extensions": ["-builtin:mcp"]` — đừng xoá |
| Extension issue về peerDependencies của pi-smart-fetch | package khai báo host dep trong `dependencies` (upstream bug, đã vá local) | vá lại sau `npm reinstall`: chuyển `@earendil-works/pi-tui`, `@sinclair/typebox` sang `peerDependencies: "*"` |
| `/reload` giết pi với "extension ctx is stale" | pi-footer chưa vá | `node scripts/pi-setup-patch-extensions.mjs` |
| `Failed to load extension … node-notifier/index.js … valid "main" entry` | `node-notifier` 12.x là ESM-only (không có `main`) → resolver kiểu cũ của pi/jiti không resolve được, `@pi-unipi/notify` chết | `node scripts/pi-setup-patch-extensions.mjs` (thêm `"main"` vào `package.json` của dependency); chạy lại sau mỗi `pi update --extensions` |
| `Failed to load extension … Tool "todo" conflicts with …pi-todo/index.min.js` | pi-farm 0.86.12 đăng ký tool `todo` trùng `@99percentpeople/pi-todo`; pi coi trùng tên là fatal và bỏ load cả extension `pp-tmux` | `node scripts/pi-farm-pp-tmux-sync.mjs` (sinh bản copy `pp_todo`), đảm bảo settings có `{ "source": "npm:pi-farm", "extensions": [] }`, rồi `/reload`; chạy lại sau mỗi `pi update pi-farm` |
| Icon statusline thành ◆/✦/`?` | terminal không dùng Nerd Font | cài Nerd Font **Mono** hoặc đổi `iconMode` |
| `advisor.json` warning "unrecognized keys" | key sai chính tả bị nuốt lặng | `node scripts/pi-setup-verify-advisor.mjs --live` |
| Warning PILENS_CFG_0003/0001 trong repo | file config trùng basename reserved của pi-lens | đừng đặt `pi-lens.json`/`pi-lsp.json`/`.pi-lens.json` trong config/ |

## Xác minh (đo trên máy này, 2026-10-21)

| Check | Kết quả |
|---|---|
| Scratch restore `--install --verify` | ✅ 27/27, cài 90s, module dirs 0 → 291 |
| Bundle `backups/pi-setup-portable.tar.gz` | ✅ 13 file, không devin/orca/agentkit, sha256 `447498b7…` |
| Secret scan | ✅ sạch |
| `--config-dir` mirror + `.pi-setup-exclude` | ✅ loại 100 file |
