<div align="center">

# juju-pi-setup

**Snapshot portable của setup [`pi`](https://github.com/earendil-works/pi) coding-agent — clone là dựng lại đủ 35 extension trên máy khác.**

pi `1.11.0` · Node `24` · Linux headless server · updated 2026-12-24

Fork/ý tưởng từ [mrgoonie/zuey-pi-setup](https://github.com/mrgoonie/zuey-pi-setup).

</div>

---

## Vì sao có repo này

`pi` không có config export/import. Repo này là cách **deterministic** mang **toàn bộ setup** sang máy khác mà không copy cache:

- `~/.pi/agent/npm/` (~300 MB) — **không cần**, pi tự `npm install` lại từ `settings.json`
- `~/.pi/agent/auth.json` — **không commit** (API key + OAuth token), login lại ở máy mới
- `~/.pi/agent/sessions/` và `missions/` — **không commit** (lịch sử/state, có thể chứa dữ liệu nội bộ)

Cơ chế: `settings.json` có mảng `packages`; pi đọc lúc khởi động và `npm install` những gì còn thiếu. Mang được manifest là mang được cả bộ extension.

---

## Quickstart (máy mới)

```bash
# 1) cài pi
npm i -g @earendil-works/pi-coding-agent

# 2) clone
git clone https://github.com/juju1704/juju-pi-setup.git
cd juju-pi-setup

# 3) diễn tập an toàn vào thư mục tạm (không đụng config thật)
./scripts/pi-setup-restore.sh --from-config config --scratch --install --verify

# 4) bản thật
./scripts/pi-setup-restore.sh --install --verify
```

Sau đó login lại các provider (auth không nằm trong repo):

```bash
pi auth check --provider opencode-go   # và /login trong pi cho từng provider
```

> **Headless server:** snapshot này chạy trên Linux server không GUI. `pi-browser-use`
> không nằm trong manifest — duyệt web dùng `pi-smart-fetch` + `pi-web-access` thay thế.
> `@injaneity/pi-computer-use` có trong manifest nhưng cần desktop/GUI để dùng.

Chi tiết đầy đủ: [**`docs/pi-setup-migration.md`**](./docs/pi-setup-migration.md).

---

## Repo chứa gì

```text
juju-pi-setup/
├── README.md                        ← bạn đang đọc
├── docs/
│   ├── pi-setup-migration.md        hướng dẫn chi tiết + troubleshooting
│   ├── skill-packs.md               skill pack ngoài repo (reverse-skill) + cách cài
│   ├── openmausbot-pi-skills.md     pi làm nguồn skill cho OpenMausBot
│   ├── openmausbot-pi-full-config.md  pi trong OpenMausBot chạy thẳng ~/.pi/agent
│   ├── openmausbot-pi-subagents.md  hiện subagent pi trong chat OpenMausBot
│   └── journals/                    nhật ký thay đổi setup theo ngày
├── fonts/                           JetBrains Mono 1.0.2 (font terminal, OFL-1.1)
├── scripts/
│   ├── pi-setup-backup.sh           đóng gói setup của máy hiện tại
│   ├── pi-setup-restore.sh          dựng lại setup trên máy mới
│   ├── pi-setup-verify-advisor.mjs  validate advisor.json theo schema thật của pi-advisor-flow
│   ├── pi-lens-compact-lsp-status.mjs  vá bundle pi-lens để status LSP gọn (xem ghi chú)
│   ├── pi-setup-patch-extensions.mjs   vá stale-ctx (pi-footer, pi-goal-x, auto-permission-system) + node-notifier main
│   ├── pi-setup-patch-extensions-auto.sh  gọi patcher khi --check thiếu (cho timer 5 phút)
│   ├── pi-setup-patch-privacy-hook.mjs  giữ grant APPROVED: dùng lại 4h/phiên trong hook AgentKit
│   ├── pi-setup-patch-core.mjs         vá Pi core: bash exit-1 probe non-error + guard NOTE block non-error
│   ├── pi-farm-pp-tmux-sync.mjs        sinh bản copy pp-tmux đổi tool `todo` → `pp_todo` (nạp lười pi-farm/src)
│   ├── pi-pkg-update-guard.mjs         cài guard khoá cập nhật pi + notify bot MausBot (config/bin/pi)
│   ├── install-reverse-skill.sh        symlink pack reverse-skill vào juju-agent-skills + claude
│   ├── pi-sync-qwen-provider.mjs       khai báo/tái dựng provider qwen (đang tắt, giữ để bật lại)
│   ├── patch-openmausbot-pi-skills.mjs     OpenMausBot: pi làm nguồn skill (--check/--install/--revert)
│   ├── patch-openmausbot-pi-config.mjs     OpenMausBot: pi chạy thẳng ~/.pi/agent
│   ├── patch-openmausbot-pi-subagents.mjs  OpenMausBot: subagent pi thành message kind=subagent
│   └── pi-subagents-bridge.js          bridge chèn vào driver pi của OpenMausBot
├── systemd/
│   └── pi-setup-patch-extensions.{service,timer}  auto re-apply extension patches mỗi 5 phút
├── backups/
│   └── pi-setup-portable.tar.gz     bundle sẵn sàng tải (đã lọc)
└── config/                          snapshot setup (plain file, git-diff được)
    ├── .pi-setup-exclude            glob loại trừ — backup tôn trọng file này
    ├── settings.json                manifest 35 packages + model/theme/compaction
    │                                (có path tuyệt đối: extension opencode-console,
    │                                 thư mục skills — xem mục tương ứng)
    ├── advisor.json                 config pi-advisor-flow (ở gốc config dir)
    ├── pi-lens-config.json          config pi-lens — nằm ở ~/.pi-lens/, NGOÀI config dir
    ├── external-configs.txt         manifest: file nào đi về đâu khi restore
    ├── APPEND_SYSTEM.md             system prompt bổ sung
    ├── models-store.json            catalog model (đỡ phải chờ refresh)
    ├── models.json                  provider tự khai (daohp, qwen đang tắt); key qua env hoặc auth.json
    ├── model-fallback/
    │   └── config.json              rule của pi-model-fallback
    ├── bin/                         launcher `pi` có pkg-update-guard + script tự viết (sync-litellm-models.sh); bin/fd, bin/pi.pre-pkg-guard bị exclude
    └── extensions/                  extension viết tay, không có trên npm
        ├── compaction-policy.ts     trigger compaction duy nhất của setup
        └── pi-footer.json           layout statusline pi-footer (giữ để bật lại)
```

`config/` là **mirror** của phần setup trong `~/.pi/agent`. Mọi thứ khác (cache, secret, lịch sử) đều không đưa vào.

### Không nằm trong repo (do tool khác sinh, tự cài lại được)


| Loại trừ                          | Sinh bởi                            | Vì sao                                                                                   |
| --------------------------------- | ----------------------------------- | ---------------------------------------------------------------------------------------- |
| `extensions/orca-*.ts` (3 file)   | Orca (`@orca-managed-pi-extension`) | glue tích hợp Orca; Orca tự sinh khi quản pi                                             |
| `extensions/agentkit-*/`          | AgentKit (`ak`)                     | hook đã sinh + cache chứa **path tuyệt đối**; `ak` tự cài lại                            |
| `missions/`, `memory/`, `skills/` | pi / AgentKit                       | state theo máy, không phải setup                                                         |
| `~/.pi/agent/agents/`, `rules/`   | AgentKit                            | tự cài lại khi `ak` chạy                                                                 |


### `.pi-setup-exclude`

`scripts/pi-setup-backup.sh --config-dir config` đọc file này (mỗi dòng 1 glob, `#` là comment) và xoá mọi file khớp sau khi mirror — nên chạy backup lại bao nhiêu lần cũng không kéo `orca-*`/`agentkit-*` vào repo:

```bash
./scripts/pi-setup-backup.sh --config-dir config   # → "loại trừ: 100 file khớp .pi-setup-exclude"
```

Ngoài các family đã sinh, file này còn bỏ `advisor-outcomes.jsonl`, `advisor-outcomes-salt` (log advisor theo máy) và `extensions/*.bak*` (backup của chính các script vá).

Cùng file này cũng dùng được cho **tarball** qua `--exclude-file`:

```bash
./scripts/pi-setup-backup.sh -o backups/pi-setup-portable.tar.gz \
  --exclude-file config/.pi-setup-exclude
```

### Config không backup được: `@pi-unipi/notify`

`~/.unipi/config/notify/config.json` chứa **token Gotify** và **botToken + chatId Telegram** → cố ý KHÔNG nằm trong `EXTERNAL_CONFIGS`; commit là lộ credential. Thiết lập lại trên máy mới:

```bash
/unipi:notify-set-gotify     # cấu hình server Gotify
/unipi:notify-set-tg         # cấu hình bot Telegram
/unipi:notify-settings       # phần còn lại
```

`pi-multix` cũng giữ credential ngoài config dir (`~/.multix/.env`) — cố ý không backup. Tạo lại trên máy mới.

### Config nằm ngoài config dir

Vài extension giữ config **ngoài** `~/.pi/agent/` → không gom được theo path tương đối. Script có danh sách riêng:

```bash
# trong scripts/pi-setup-backup.sh
EXTERNAL_CONFIGS=(
	"~/.pi-lens/config.json:pi-lens-config.json"
)
```

- Backup copy mỗi file tồn tại vào artifact dưới `<name>` (`pi-lens-config.json`), cộng **`external-configs.txt`** — manifest `<name>=<đường dẫn dạng ~>`.
- Restore đọc manifest và đặt file về đúng chỗ (`mkdir -p`, snapshot file cũ thành `*.bak.<timestamp>`).
- Manifest dùng `~` thay `/home/...` → artifact không lộ path máy.
- Thêm config ngoài khác = thêm 1 dòng vào `EXTERNAL_CONFIGS`; restore không cần sửa.

> ⚠️ **Tên artifact không được trùng basename config của pi-lens:** `pi-lens.json`,
> `pi-lsp.json`, `.pi-lens.json`. pi-lens walk ngược lên từ **mọi** thư mục nó resolve
> config và khớp **đúng basename** → artifact tên `config/pi-lens.json` bị đọc như
> project config deprecated → warning PILENS_CFG mỗi session trong repo. Đặt tên
> `pi-lens-config.json` là vì vậy; script có guard `pi_lens_reserved_name` cảnh báo
> nếu tên cũ quay lại.

---

## 34 extension trong snapshot

`settings.json` hiện có 34 mục. `@narumitw/pi-usage` đã gỡ ngày 28/12/2026 vì footer trùng
quota với `pi-quotas` (dòng `zen 5% ...`); muốn lại thì `pi install npm:@narumitw/pi-usage`.


| #   | Package                              | Chức năng                                                                                                         |
| --- | ------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| 1   | `pi-web-access`                      | web search, fetch URL, clone repo GitHub, đọc PDF, hiểu YouTube + video local                                     |
| 2   | `pi-mcp-adapter`                     | MCP adapter (xem mục xung đột `builtin:mcp` bên dưới)                                                             |
| 3   | `pi-subagents`                       | subagent delegation + workflow đa-agent                                                                           |
| 4   | `@tintinweb/pi-subagents`            | subagent bổ sung (song song với pi-subagents)                                                                     |
| 5   | `subagents-pi`                       | panel/statusline subagent                                                                                         |
| 6   | `pi-goal-x`                          | `/goal`: goal planning, progress bền, auditor kiểm hoàn thành                                                     |
| 7   | `pi-background-tasks`                | background shell task, agent ủy quyền read-only, run có attest                                                    |
| 8   | `pi-model-fallback`                  | đổi sang model fallback theo **rule** (provider/model + HTTP 429/5xx) khi provider lỗi                            |
| 9   | `pi-simplify`                        | review code vừa đổi: clarity, consistency, maintainability                                                        |
| 10  | `pi-footer`                          | statusline nhiều hàng, tùy biến (statusline hiện dùng `pi-fast-tui`)                                              |
| 11  | `pi-powerline-footer`                | status bar kiểu powerline (hiện **tắt** qua `"extensions": []`)                                                   |
| 12  | `statusline-pi`                      | statusline bổ sung                                                                                                |
| 13  | `pi-memory`                          | memory + semantic search (qmd) trên daily log / long-term / scratchpad                                            |
| 14  | `pi-worktree`                        | quản lý git worktree, workspace cô lập 1 lệnh                                                                     |
| 15  | `@99percentpeople/pi-todo`           | todo nguyên tử tối giản: xoá bằng omission, sống qua compaction                                                   |
| 16  | `@juicesharp/rpiv-ask-user-question` | hỏi user bằng questionnaire trắc nghiệm thay vì đoán                                                              |
| 17  | `@juicesharp/rpiv-btw`               | `/btw`: hỏi nhanh 1 câu bằng main model không làm bẩn hội thoại                                                   |
| 18  | `@pi-unipi/notify`                   | notify khi agent xong/lỗi: OS native, Gotify, Telegram, ntfy (⚠ config chứa credential — không backup)            |
| 19  | `pi-smart-fetch` **(pin 0.3.23)**    | `web_fetch` giả TLS fingerprint desktop + defuddle extraction                                                     |
| 20  | `pi-advisor-flow`                    | Executor/Advisor: ý kiến thứ 2 từ model mạnh hơn, review gate trước plan / sau fail lặp / trước khi kết luận xong |
| 21  | `@tmustier/pi-session-recap`         | recap "while you were away" khi quay lại session                                                                  |
| 22  | `pi-lens`                            | LSP diagnostics + navigation, linter/type-checker, formatter, ast-grep/tree-sitter                                |
| 23  | `@pinet/model-aware-compaction`      | compaction theo cửa sổ model — **tắt**, `compaction-policy.ts` đã làm việc này                                    |
| 24  | `pi-multix`                          | sinh/xử lý media qua multix CLI (credential ở `~/.multix/.env`)                                                   |
| 25  | `pi-fast-tui`                        | TUI: header, footer, thinking peek, card cho từng tool + card `codemode` (thay `pi-footer`)                       |
| 26  | `pi-farm`                            | CLI `pp` (farm/parallel) — extension `pp-tmux` tắt qua `"extensions": []`                                         |
| 27  | `@iiiokojiadbi/shift`                | memory bền theo project: `/shift` ghi "thư cho chính mình" (decisions, đã verify, việc tiếp theo) để session sau tiếp tục |
| 28  | `auto-permission-system`             | zero-trust: sandbox OS (bwrap) cho bash, tool guard read/write/MCP, quét secret + redact, audit log; `/security`, `/sandbox`, `/permission-mode` |
| 29  | `pi-decision-router`                 | tự trả lời câu hỏi của agent bằng child `pi --no-tools` (env trong `decision-router.sh`), audit JSONL; `/decision-router-status`, `-log`, `-toggle`. **TẮT trong terminal tương tác** (`PI_DECISION_ROUTER_ENABLED=0`) vì chặn `ctx.ui.select` của `/permission-mode`; bot/systemd không source `~/.bashrc` nên vẫn ON mặc định |
| 30  | `@twkrash/pi-session-inspector`       | local-first analytics cho session pi: token/cost, models, tool calls, subagent/AgentRun, skills, history; lệnh `/session-inspector` (`ui`/`tui`/`snapshot`/`json`) đọc session JSONL đã lưu. Vá `pi-setup-patch-extensions.mjs`: UI bind IPv4 `tailscale0` (hoặc `PI_SESSION_INSPECTOR_HOST`), Host/Origin/CSP/WebSocket live theo host đó → mở trực tiếp qua tailnet (peer chỉ loopback + 100.64.0.0/10) |
| 31  | `@injaneity/pi-computer-use`          | quan sát và điều khiển app GUI (macOS/Windows/Linux) cho agent; cần desktop/GUI để dùng                                       |
| 32  | `pi-impeccable`                       | chạy Impeccable skills từ pi mà không chặn agent                                                                  |
| 33  | `modern-web-guidance`                 | tra cứu best practices web hiện đại (HTML/CSS/API trình duyệt, Chrome extensions)                                |
| 34  | `@latentminds/pi-quotas`              | theo dõi quota/rate limit còn lại của provider đã cấu hình: `/quotas`, `/tokens`, `/quotas:settings`, footer status + cảnh báo quota; đọc credential sẵn có trong `auth.json`, không tạo secret mới |


> Version **chỉ để tham khảo tại thời điểm snapshot**; source of truth là `config/settings.json`.
> Chỉ `pi-smart-fetch` pin cứng, còn lại float → máy mới lấy bản mới nhất. Pin trong
> `config/settings.json` nếu cần khớp tuyệt đối.

### Xung đột `builtin:mcp` ↔ `pi-mcp-adapter`

Cả hai đăng ký `/mcp` → `settings.json` có `"extensions": ["-builtin:mcp"]` để tắt
bản built-in, giữ `pi-mcp-adapter` (đầy đủ hơn: quản qua `mcp.json` + tool `mcp__*`).
Xoá dòng đó nếu muốn dùng built-in.

Server MCP toàn cục (GitLab/Redmine/Jira/…) **không** do repo này quản: nguồn duy nhất là
`repo/juju-workspace-setup/mcp/servers.yaml` + `ak secrets`, render ra `~/.config/mcp/mcp.json`;
`~/.pi/agent/mcp.json` phải rỗng. `JUJU_DEV_MCP_REGISTRY` vẫn là override compat nhưng phải
qua trust boundary (owner/perms/allowlist, không `/tmp`); secret compat `~/.config/juju-devops/*`
giữ nguyên. `REDMINE_DANGEROUSLY_ACCEPT_INVALID_CERTS: "1"` đã được Juju sign-off (item 39,
event `e263`), giữ nguyên. Rotate token và xử lý 401: xem
[`docs/pi-setup-migration.md`](docs/pi-setup-migration.md#mcp-server-toàn-cục-từ-juju-workspace-setup)
và `repo/juju-workspace-setup/README.md`.

Phần **không** backup (đều là state/secret theo máy):


| Path                                                              | Nội dung                                                                | Cách dựng lại                             |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------- | ----------------------------------------- |
| `~/.agents/skills/`                                               | skill dùng chung Orca + agent khác                                      | cài lại bằng AgentKit `ak` / symlink pack |


### OpenCode Console (`@opencode/console`)

Package npm `@opencode/console` (bin `opencode-console`) gắn pi vào một **workspace**
OpenCode Console: model, MCP server, instructions, skills và policy của workspace được
đồng bộ về máy.

```bash
npx -y @opencode/console setup pi     # login (device flow) + trỏ pi vào workspace
npx -y @opencode/console status       # account / workspace / số model / lần sync cuối
npx -y @opencode/console sync         # kéo config mới (--refresh-agents ghi lại settings)
npx -y @opencode/console setup pi --remove         # gỡ: trả defaultProvider/defaultModel cũ
npx -y @opencode/console setup pi --keep-provider  # không đổi provider ký tên sẵn của harness
```

Nó ghi hai chỗ:

- `~/.pi/agent/settings.json`: thêm **path tuyệt đối** `~/.local/share/opencode-console/cli/pi-extension.js`
vào `extensions[]`, đặt `defaultProvider: "opencode"` + `defaultModel: "claude-sonnet-5-5"`,
và snapshot file cũ thành `settings.json.opencode-console.bak`. Giá trị gốc được lưu
trong `pi.json` để `--remove` khôi phục.
- `~/.local/share/opencode-console/`: `credential.json`, `pi.json`, `pi/skills.json`,
`cli/` (bản CLI tự cài + `pi-extension.js`) — **không** nằm trong backup vì chứa credential.

Hệ quả cho backup/restore: `config/settings.json` mang một path tuyệt đối
(`/home/juju/...`). Trên máy mới, chạy lại `npx @opencode/console setup pi` để nó ghi lại
entry theo `$HOME` mới; nếu không dùng Console thì xoá dòng đó khỏi `extensions[]` thay vì
bê nguyên. `opencode-console` tự update build của nó (tắt bằng
`OPENCODE_CONSOLE_AUTO_UPDATE=off`); policy check gọi qua `opencode-console check` (stdin
JSON `{action, resources}`, exit 0 = allow, 2 = deny).

#### Credential của `opencode-go` nằm ở đâu (bẫy chẩn đoán)

`pi auth check --provider opencode-go` trả **`not_ready`** trên máy này là **bình thường**,
không phải lỗi cấu hình. Lệnh CLI không nạp extension nên chỉ đọc `~/.pi/agent/auth.json`;
trong khi credential thật của `opencode-go` do extension Console cấp lúc chạy:

- `pi-extension.js` gọi `registerProvider("opencode-go", { auth: { apiKey: { resolve } } })`;
- `resolve` lấy OAuth token (`access`, `refresh`, `expires`) từ
  `~/.local/share/opencode-console/credential.json` và tự refresh.

Hệ quả: runtime chạy tốt trong khi `pi auth check` báo thiếu. **Đừng "sửa" bằng
`pi auth login opencode-go --api-key`** — pi không validate input rỗng, nó in
"Saved API key" rồi ghi chuỗi 0 ký tự vào `auth.json`, tạo entry rỗng gây nhầm lẫn mà
không ảnh hưởng runtime.

Cách kiểm chứng đúng (theo runtime, không theo CLI):

```bash
# đếm số lượt provider opencode-go đã phục vụ trong session hiện tại
grep -o '"provider":"opencode-go"' ~/.pi/agent/sessions/*/*.jsonl | wc -l
```

hoặc xem `/model`. Khi token Console hết hạn: chạy lại `npx -y @opencode/console setup pi`
(hoặc `opencode-console sync`) chứ không nhập API key tay.

---

## Codemode

`codemode` là built-in extension của pi: model viết một script JavaScript chạy trong
QuickJS sandbox, script gọi các tool khác qua `tools.<name>(args)` và chỉ **output của
script** quay về context — dùng để chạy nhiều call song song (`Promise.allSettled`), lọc
output lớn trước khi model thấy, và gọi non-LLM model qua `models.classify()` /
`models.generateImages()`.

Bật bằng `defaultTools` trong `config/settings.json`:

```json
"defaultTools": ["+codemode"]
```

`+name` là dạng bổ sung: `read`/`bash`/`edit`/`write` mặc định vẫn được khai báo trực
tiếp, `codemode` thêm vào (khác với list tên trần, vốn thay thế toàn bộ selection). Muốn
cho một lần chạy: `pi --tools +codemode`. Biến thể `codemode.mode: "only"` ẩn mọi tool
khác khỏi model và bắt đi qua script — snapshot giữ mặc định `"on"`.

Giới hạn đáng nhớ: 2 worker/session-process (`PI_CODEMODE_MAX_WORKERS`), 256 MB/script,
script không tự gọi `codemode` lồng nhau, và `store()`/`load()` chỉ giữ JSON nhỏ
(≤256K/khoá) chứ không phải chỗ chứa ảnh.

**omp không có codemode** — `omp --tools codemode` báo `Unknown tool`. Tương đương gần
nhất là `eval` (Python/JS cell, có helper browser/computer), mặc định đã bật; đừng thêm
`codemode` vào config của omp.

---

## Statusline

Statusline hiện là **`pi-fast-tui`** (header + footer + thinking peek + card tool). `pi-footer`
nằm trong `packages`; `config/extensions/pi-footer.json` giữ layout 3 hàng khi cần bật lại:
bỏ `"npm:pi-fast-tui"`, rồi `/reload`.

### pi-footer (khi bật lại)

Layout **3 hàng**, không rơi widget nào: hàng `extensionStatusRow` bị ẩn qua `hiddenKeys` và status của
extension khác được kéo lên hàng 3 dưới dạng widget `external-status`.

> ⚠️ `hiddenKeys` là danh sách **đúng tuyệt đối**, không wildcard. Extension mới publish
> status key khác → hàng thứ 4 quay lại; thêm key vào `hiddenKeys` (hoặc `/footer`).

> ⚠️ Config dùng `"iconMode": "nerd"` → terminal cần **Nerd Font** (bản Mono) để icon
> hiển thị; font `fonts/` trong repo là JetBrains Mono **chưa patch** — cài nó rồi trỏ
> terminal vào là cách chắc chắn để icon vỡ. Hoặc đổi `iconMode` sang `"emoji"`/`"text"`.

### Font terminal: cần Nerd Font

Mọi icon statusline là codepoint **Private Use Area** của Nerd Fonts — font thường không có,
terminal sẽ fallback sang font khác và icon thành hình vô nghĩa (◆, ✦, `?`) thay vì báo lỗi.

```bash
# Linux (user-local)
mkdir -p ~/.local/share/fonts
# tải Nerd Font bản *Mono*, VD:
#   https://github.com/ryanoasis/nerd-fonts/releases → JetBrainsMono.zip
fc-cache -fv
```

Rồi trỏ terminal về font đó. Bỏ qua nếu đổi `iconMode` sang `emoji`/`text`.

---

## pi-model-fallback

Đổi model theo rule khi provider trả HTTP status khớp rule (mặc định `429`, `500`, `502`,
`503`, `504`), state bền + cooldown (`429` → 72h, `5xx` → 10 phút; header `Retry-After` /
`x-ratelimit-reset*` ghi đè khi có). Rule khớp theo thứ tự, cái đầu thắng.

```bash
/model-fallback:status   # trạng thái, entry durable nào đang active
/model-fallback:reset    # xoá durable state, về model trước fallback
```

Config ở `~/.pi/agent/model-fallback/config.json`. Snapshot này dùng 3 rule: mặc định
executor là `opencode-go/deepseek-v4.1-flash` (28/12/2026, đổi từ bản fast vì quota đắt;
bản fast vẫn giữ trong `enabledModels` để gọi khi cần); khi lỗi 429/5xx thì bản flash rơi
về `daohp/opencode-go/deepseek-v4.1-flash`, còn daohp quay lại `opencode-go/deepseek-v4.1-flash`.
`opencode-go/deepseek-v4-pro` bị tắt model access trong workspace Go Plus và
`opencode/deepseek-v4.1-flash-ultra-fast` cần balance OpenCode API (không thuộc Go Plus) nên
đã gỡ khỏi `enabledModels` và `models.json` ngày 28/12/2026.
`qwen-token-plan-individual` tắt
ngày 28/12/2026 (chuyển sang OpenCode Go Plus) nhưng **vẫn giữ block provider trong
`models.json` + key trong `auth.json` để bật lại khi cần**: chỉ thêm model qwen vào
`enabledModels` (và đổi default nếu muốn). Advisor hiện trỏ `opencode-go/qwen4-max`.
`state.json` cùng thư mục là state theo máy → không backup.

Mỗi đích fallback **phải là provider được khai trong `models.json` hoặc registry của extension**.
Provider chỉ có trong `models-store.json` (catalog cache pi fetch về) là bẫy: cache bị prune →
tầng đó chết với `model not found` và cả turn fail. `scripts/pi-sync-qwen-provider.mjs` vẫn
giữ để tái dựng block qwen từ cache nếu cần.

> ⚠️ Lỗi kết nối **không có HTTP status** (ECONNRESET, `terminated`, `Request timed out.`)
> được extension map thành `503`, nên rule vẫn bắn. Nhưng fallback không cứu được sự cố
> **DNS của cả máy**: ngày 12/12/2026 resolver LAN `192.168.1.26` chết trong lúc docker
> restart làm tailscaled cấu hình lại DNS, cả `litellm.daohp.com` và `opencode.ai` đều
> `EAI_AGAIN` → fallback chuyển đúng đích nhưng đích cũng không phân giải được.
> Xử lý: đặt resolver dự phòng trong `/etc/systemd/resolved.conf`
> (`DNS=192.168.1.26 1.1.1.1 8.8.8.8`, `FallbackDNS=1.1.1.1 8.8.8.8`, `Domains=~.`).

---

## `pi-advisor-flow` — extension advisor duy nhất

Setup chỉ giữ **`pi-advisor-flow`**: config `~/.pi/agent/advisor.json` (gốc config dir),
review gate tự động. Validate bằng `scripts/pi-setup-verify-advisor.mjs` — extension nuốt
key lạ không lỗi, chỉ notify "preserved but ignored" → key sai chính tả **trông như đã config
nhưng không có tác dụng**. Script replay đúng 2 check extension chạy lúc load.
(`advisor-pi` đã gỡ: nó đọc `advisor-pi-preferences/` riêng và gây nhầm file config.)

```bash
node scripts/pi-setup-verify-advisor.mjs          # validate file trong repo
node scripts/pi-setup-verify-advisor.mjs --live   # + file đang chạy, so 2 bản
```

---

## `pi-lens` (LSP)

pi không có LSP built-in → phải là extension. Config **ngoài** config dir:
`~/.pi-lens/config.json` (restore qua `external-configs.txt`):

```json
{
  "lsp": { "enabled": true },
  "widget": { "visible": false },
  "format": { "enabled": false },
  "autofix": { "enabled": false },
  "ui": { "compactLspStatus": true }
}
```

- `format`/`autofix` **false** — package mặc định `true` nghĩa là nó format và apply
quickfix lên code bạn sửa; chỉ bật khi muốn.
- `ui.compactLspStatus` **true** — pi-lens ≥4.4 có sẵn option này (issue #3099):
status `LSP ✓`/`LSP ✗` thay vì liệt kê tên server. Với bản ≤4.1.x phải vá bundle
bằng `scripts/pi-lens-compact-lsp-status.mjs` (script dừng exit 1/2 khi bundle đổi
shape, không đoán bừa). `npm update` ghi đè bundle → chạy lại script khi cần.

---

## pi-quotas (theo dõi hạn mức provider)

`@latentminds/pi-quotas` hiển thị quota/rate limit còn lại của các provider đã cấu hình
(Anthropic, OpenAI Codex, GitHub Copilot, OpenRouter, Synthetic, Grok, Z.ai, OpenCode Go,
Kimi Code, Ollama Cloud). Extension đọc credential sẵn có trong `~/.pi/agent/auth.json`
(và `~/.codex/auth.json`, `OPENCODE_GO_API_KEY`… nếu có) để gọi endpoint usage của từng
provider — không tạo secret mới.

- `/quotas` — dashboard tất cả provider; `/tokens` — token/cost theo session.
- `/quotas:settings` — bật/tắt widget footer, cảnh báo quota và từng nhóm lệnh.
- Footer (dưới dòng status `pi-footer` của package `pi-footer`) có 2 dòng thuộc package này:
  `pi-quotas-usage` (`5h:95% left (↺in 2h 25m) weekly:... monthly:...`) và
  `pi-quotas-token-status` (`5h:$0.21 · wk:$0.55 · mo:$0.83`). Dòng `zen 5% ↻2h25m · ...`
  trước đây là của `@narumitw/pi-usage`, đã gỡ để tránh trùng quota.
- Config đã backup: `config/extensions/quotas.json`.
- Package nằm trong `config/settings.json` (`npm:@latentminds/pi-quotas`); máy mới chỉ
  cần `./scripts/pi-setup-restore.sh --install` để pi tự cài lại.

---

## Compaction: khi nào compact vs summary được dài bao nhiêu

Hai nút độc lập, gộp làm một là cách để session chết với
`Compaction failed: generation hit the token cap`:

- **Khi nào compact**: extension local `config/extensions/compaction-policy.ts` —
**40%** cửa sổ cho model ≥500K context, **75%** cho model nhỏ hơn, nghỉ 60s giữa các
request và **backoff 10 phút** sau compaction lỗi (để không re-arm ~500K token
summarization ngay turn kế).
- **Summary được dài bao nhiêu**: pi core — `min(floor(0.8 × compaction.reserveTokens), model.maxTokens)`. Default `reserveTokens: 16384` → cap summary **13,107 token**;
UPDATE summarization của pi tăng đơn điệu nên session dài vượt cap → fail.
- Snapshot ship `compaction.modelOverrides` với `reserveTokens: 60000` (→ cap ~48K)
cho các model cửa sổ ≥500K trong `enabledModels`. `reserveTokens` global giữ 16384
vì nó còn là native trigger reserve — phải nhỏ cho cửa sổ nhỏ.
- `@pinet/model-aware-compaction` cài nhưng **tắt** (`enabled: false`): rule trùng 2
ngưỡng trên, và khi lỗi nó re-arm ngay (`onError` xoá `triggeredModelKey`) → retry
summarization đắt tiền mỗi turn.

---

## Scripts

Các script setup **không hỏi xác nhận** — an toàn để chạy trong script/CI. Rủi ro xử lý
bằng snapshot + cảnh báo stderr. Script vá dừng exit 2 thay vì đoán khi code đổi hình.

### `pi-setup-patch-extensions.mjs`

`/reload` invalidate runner cũ; extension giữ `ctx` trong hàm render chạy sau đó ném
`Error: This extension ctx is stale…` và pi coi đó là fatal → tiến trình chết.


| Patch           | Fix                                                                                                                                                                                                                                                                                             |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pi-footer`     | bọc `ctx.getContextUsage()` trong render bằng try/catch, trả `[]` cho frame cũ; footer áp lại bằng ctx mới ở `session_start` kế                                                                                                                                                                 |
| `pi-goal-x`     | 0.32.x đã fix upstream (capture `goalCwd`/`storage` lúc đăng ký widget) — script nhận dạng cả bản vá tay lẫn bản npm đã fix, vá tay cho bản ≤0.31.x                                                                                                                                             |
| `auto-permission-system` | `/permission-mode` mở selector bằng `await ctx.ui.select(...)`; nếu session bị reload/thay thế lúc selector còn mở thì handler resume với `ctx` cũ → ném `This extension ctx is stale…` và mất thay đổi mode. Vá: bọc `pickMode(...)` trong `try/catch`, nuốt đúng lỗi stale ctx |
| `node-notifier` | 12.x là ESM-only (chỉ `exports`, không `main`) → nhánh phân giải module kiểu cũ của pi/jiti tìm `<pkg>/index.js` và `@pi-unipi/notify` chết lúc load (`Failed to load extension … valid "main" entry`) → thêm `"main": "./dist/index.js"` vào `package.json`; resolver chuẩn vẫn dùng `exports` |


```bash
node scripts/pi-setup-patch-extensions.mjs           # vá (idempotent, backup trước)
node scripts/pi-setup-patch-extensions.mjs --check   # báo trạng thái: 0 = đủ, 1 = thiếu
```

> ⚠ Vá nằm trong `node_modules` → **chạy lại sau mỗi `pi update`** hoặc cài lại package.

### `pi-setup-patch-extensions-auto.sh` + `systemd/`

Theo dõi patch extension bằng timer user mỗi 5 phút (`--check` rồi chỉ gọi patcher khi
thiếu, rẻ ~0.1s). Cài/cập nhật unit từ repo (đường dẫn WorkingDirectory/ExecStart ghi
cứng repo này — sửa nếu clone ở chỗ khác):

```bash
cp systemd/pi-setup-patch-extensions.{service,timer} ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now pi-setup-patch-extensions.timer
```

### `pi-setup-patch-privacy-hook.mjs`

Vá hook AgentKit `privacy-block.cjs` để grant `APPROVED:` đã duyệt dùng lại **4 giờ trong
phiên** (marker vẫn bắt buộc mỗi lần), tránh vòng lặp block khi bot đọc 2 file liên tiếp;
ghiệm `agentkit-hooks-engineer` nằm ngoài npm nên chỉ mất khi cài lại AgentKit. Chi tiết
ca test: [`docs/journals/2026-12-21-chef-tool-errors-case-study.md`](./docs/journals/2026-12-21-chef-tool-errors-case-study.md).

```bash
node scripts/pi-setup-patch-privacy-hook.mjs --check   # 0 = đã vá, 1 = cần áp, 2 = lỗi anchor
node scripts/pi-setup-patch-privacy-hook.mjs           # vá (idempotent, backup .bak-pi-setup)
```

### `pi-setup-patch-core.mjs`

Vá trực tiếp package managed Pi (`~/.pi/agent/install/releases/<current-version>/node_modules/@earendil-works/`): bash tool trong cả bundle CLI (`pi-coding-agent/dist/bundle/chunks/chunk-MQWENWES.js`) lẫn bản unbundled (`pi-coding-agent/dist/core/tools/bash.js`) không còn đánh `isError` cho exit 1 của probe `grep/rg/diff/test` cuối lệnh (thay bằng `[exit 1: no matches/false]`); `pi-agent-core/dist/agent-loop.js` và bản bundle của nó không đánh `isError` cho guard block có reason bắt đầu `NOTE: This is not an error` (tool vẫn không chạy). `--root <dir>` để test trên bản copy; backup `.bak-pi-setup-patch`, idempotent, có `--revert`/`--self-test`.

```bash
node scripts/pi-setup-patch-core.mjs --self-test
node scripts/pi-setup-patch-core.mjs --check
node scripts/pi-setup-patch-core.mjs --install
node scripts/pi-setup-patch-core.mjs --revert
```

> ⚠ Vá nằm trong managed Pi release → **chạy lại sau mỗi `pi update`**; `upgrade-mausbot.sh` cũng gọi lại sau khi nâng OpenMausBot.

### `pi-farm-pp-tmux-sync.mjs`

`pi-farm` đăng ký tool `todo`, trùng tên với tool `todo` của `@99percentpeople/pi-todo`.
pi coi trùng tên tool giữa hai extension là fatal (`detectExtensionConflicts`) → không
load được `pi-farm/extensions/pp-tmux.js`:

```text
Error: Failed to load extension ".../pi-farm/extensions/pp-tmux.js":
Tool "todo" conflicts with .../@99percentpeople/pi-todo/index.min.js
```

Cách xử lý: extension gốc của pi-farm bị tắt bằng settings, package vẫn cài (CLI `pp`
còn nguyên), và một **bản copy cục bộ** `config/extensions/pi-farm-pp-tmux.js` giữ toàn
bộ `/pp-*` command + tool `schedule` + panel, chỉ đổi tool thành `pp_todo`:

```json
{ "source": "npm:pi-farm", "extensions": [] }
```

```bash
node scripts/pi-farm-pp-tmux-sync.mjs           # sinh lại bản copy từ package đang cài
node scripts/pi-farm-pp-tmux-sync.mjs --check   # 0 = khớp pi-farm hiện tại, 1 = cần sync
```

Script rewrite mọi static import từ `../src/*` sang nạp lười `__piFarmModule()`
(`createRequire` trong `try/catch`; tương đối với chính file extension, không hard-code
`$HOME`) — nếu `pi update` tạm xoá `pi-farm/src/*` thì extension vẫn load được, chỉ tool
báo lỗi khi dùng thay vì giết pi. Script cũng đổi tên tool và validate (không còn static
import tới `pi-farm/src`, còn `pp_todo`, `node --check`). Anchor không khớp hoặc validate
fail → exit 2 và **không** ghi (file cũ giữ nguyên). Idempotent; cảnh báo nếu settings vẫn
bật bundled extension.

> ⚠ Bản copy dùng `src/*` **sống** từ package pi-farm → **chạy lại sau mỗi
> `pi update pi-farm`**, rồi `/reload` trong pi.

### `pi-pkg-update-guard.mjs`

`pi update|install|remove|uninstall` ghi đè toàn bộ `~/.pi/agent/npm`; một turn MausBot
spawn đúng lúc đó sẽ chết vì extension import phải file tạm thời chưa có
(`Cannot find module '../npm/node_modules/pi-farm/src/panel.js'` → `pi process exited
before replying`). Guard nằm trong launcher `~/.pi/agent/bin/pi` (mirror tại
`config/bin/pi`), dùng chung cho terminal và MausBot:

- lệnh update/install/remove/uninstall lấy **flock độc quyền**
  `~/.pi/agent/.pkg-update.lock`, gửi `openmausbot send` tới các bot đang working
  ("pi đang cập nhật gói, đợi tí") rồi mới chạy pi thật, giữ khoá tới khi xong;
- mọi lệnh `pi` khác lấy **flock chia sẻ** (chờ update xong, timeout rồi báo lỗi),
  giữ khoá thêm 10s đầu để pi kịp nạp extension nhưng không để fd khoá lọt vào phiên
  (tránh deadlock khi chính phiên chạy `pi update`);
- fail-soft: thiếu `flock`/`jq`/`openmausbot` hoặc server MausBot tắt thì vẫn chạy pi
  bình thường, chỉ bỏ khoá/notify.

```bash
node scripts/pi-pkg-update-guard.mjs --check      # 0 = khớp config/bin/pi
node scripts/pi-pkg-update-guard.mjs --install    # backup → ~/.pi/agent/bin/pi.pre-pkg-guard
node scripts/pi-pkg-update-guard.mjs --self-test  # test lock/notify/timeout bằng stub
node scripts/pi-pkg-update-guard.mjs --revert
```

Biến môi trường: `PI_PKG_LOCK_WAIT` (mặc định 180s), `PI_PKG_LOCK_HOLD` (mặc định 10s),
`PI_PKG_NOTIFY=0` để tắt notification. Hết thời gian chờ lock, launcher thoát **exit 75**
kèm thông báo "đang cập nhật gói … thử lại sau". Sau khi restore `config/bin/pi` đã có sẵn
guard; nếu launcher bị ghi đè (cài lại pi), chạy lại `--install`.

### `pi-setup-backup.sh`

```bash
./scripts/pi-setup-backup.sh                        # → ./pi-setup-portable.tar.gz (chỉ setup)
./scripts/pi-setup-backup.sh --config-dir config     # → cập nhật config/ trong repo
./scripts/pi-setup-backup.sh --skills --hooks        # thêm skills + hooks
./scripts/pi-setup-backup.sh -o backups/pi-setup-portable.tar.gz \
  --exclude-file config/.pi-setup-exclude            # bundle đã lọc
./scripts/pi-setup-backup.sh --dry-run
```


| Opt-in (KHÔNG mặc định) | Lấy gì                                                        |
| ----------------------- | ------------------------------------------------------------- |
| `--auth`                | `auth.json` ⚠ chứa credential → đừng bao giờ publish artifact |
| `--skills`              | `skills/` (dereference symlink)                               |
| `--hooks`               | `hooks/` trong `~/.pi/agent`                                  |
| `--memory`              | `memory/`                                                     |
| `--missions`            | `missions/` ⚠ state pi-goal-x, có thể chứa tên project        |
| `--sessions`            | `sessions/` (lịch sử chat)                                    |



| Opt-out           | Hiệu quả                                                     |
| ----------------- | ------------------------------------------------------------ |
| `--no-statusline` | Không backup config statusline → máy mới giữ layout mặc định |


Script còn: ghi temp file rồi `mv` (artifact không hỏng khi ngắt giữa chừng) · **quét
secret** (`sk-*`, `ghp_*`, `xox*`, `BEGIN PRIVATE KEY`, `api_key=…`) · cảnh báo symlink
trỏ ra ngoài · báo extension config có được backup không · nén deterministic (`gzip -n`
→ cùng nội dung cùng SHA-256) · từ chối ghi `--config-dir` vào `$HOME`, `/`, hoặc chính
config dir của pi.

### `pi-setup-restore.sh`


| Option              | Hiệu quả                                             |
| ------------------- | ---------------------------------------------------- |
| `--from-config DIR` | restore từ `config/` (plain file)                    |
| `--bundle FILE`     | restore từ `.tar.gz`                                 |
| `--target DIR`      | đích khác `~/.pi/agent`                              |
| `--scratch`         | đích thư mục tạm — diễn tập an toàn                  |
| `--install`         | chạy pi headless 1 lần để cài extension (\~2-3 phút) |
| `--verify`          | so số extension đã cài với `settings.json`           |
| `--with-trust`      | copy cả `trust.json`                                 |
| `--dry-run`         | chỉ in, không ghi                                    |


Trước khi ghi đè, `settings.json` **và** `auth.json` (khi có trong nguồn) được snapshot
thành `*.bak.<timestamp>`. Script đặt `trap ERR` — không bao giờ thoát im lặng.

### `install-reverse-skill.sh`

Clone [reverse-skill](https://github.com/zhaoxuya520/reverse-skill) rồi symlink **một**
entry router vào hai thư mục skill chuẩn của máy — không thêm entry riêng vào
`settings.json`. Chi tiết + lý do thiết kế: [`docs/skill-packs.md`](docs/skill-packs.md).

```bash
./scripts/install-reverse-skill.sh                      # cả hai đích, idempotent
./scripts/install-reverse-skill.sh --dry-run            # in ra sẽ làm gì
./scripts/install-reverse-skill.sh --client agents --ref v1.0.1   # chỉ juju-agent-skills, ghim tag
```


| Option           | Hiệu quả                                                              |
| ---------------- | --------------------------------------------------------------------- |
| `--dir DIR`      | nơi clone pack (mặc định `~/juju-projects/repo/reverse-skill`)        |
| `--ref REF`      | checkout tag/commit sau khi clone → cài lặp lại được                  |
| `--client WHICH` | `agents` (juju-agent-skills → omp + pi) | `claude` | `all` (mặc định) |
| `--no-pull`      | không `git pull` khi repo đã tồn tại                                  |
| `--dry-run`      | chỉ in                                                                |


`settings.json` khai báo thêm thư mục skill dùng chung bằng **path tuyệt đối**
(`skills: ["/home/juju/juju-projects/repo/juju-agent-skills/skills"]`) — trên máy mới phải
sửa lại path này (hoặc bỏ entry) sau khi clone skills repo, vì restore chỉ bê nguyên chuỗi.

Link **thư mục `skills/`**, không link từng skill con → catalog thêm 1 entry (~90 token)
thay vì 45 (~1.789 token, đo 7.159 ký tự); pi 1.5.2 `loadSkills` trả `count=1` khi kiểm. Script **không**
cài toolchain (`jadx`, `frida`, `ghidra`, …) — đó là `skills/scripts/bootstrap-reverse.sh`
của pack, chạy riêng khi bạn muốn.

---

## OpenMausBot patches (OpenMausBot→pi)

Các patch vá bundle `dist-server/` của gói npm `openmausbot` sau mỗi lần nâng MausBot;
chủ sở hữu là **Pi Keeper**. Pipeline `scripts/openmausbot-patches-auto.sh`
tự gọi chúng (check → install → restart → verify cả 3 engine `pi`/`claude`/`omp`).
`patch-openmausbot-pi-bot-profile.mjs` + `pi-bot-profile.mjs` tách profile extension
tối giản cho lượt bot RPC (~2,3s thay vì ~10,5s), giữ nguyên 34 package cho pi gõ tay.

```bash
node scripts/patch-openmausbot-pi-skills.mjs --check        # map skill pi/omp vào Bot Settings → Skills
node scripts/patch-openmausbot-pi-config.mjs --check        # lượt pi chạy thẳng ~/.pi/agent
node scripts/patch-openmausbot-pi-subagents.mjs --check     # subagent pi hiện trong chat
node scripts/patch-openmausbot-pi-bot-profile.mjs --check   # profile bot tối giản
node scripts/pi-bot-profile.mjs --check                     # trạng thái bật/tắt profile
```

Chi tiết: [`docs/openmausbot-3-engines-parity.md`](./docs/openmausbot-3-engines-parity.md),
[`docs/openmausbot-pi-skills.md`](./docs/openmausbot-pi-skills.md),
[`docs/openmausbot-pi-full-config.md`](./docs/openmausbot-pi-full-config.md),
[`docs/openmausbot-pi-subagents.md`](./docs/openmausbot-pi-subagents.md).

## Hạn chế đã biết

- **`auth.json` không trong repo** (secret) → `/login` lại ở máy mới.
- **`sessions/`, `missions/` không trong repo** → lịch sử không migrate; tự backup bằng
`--sessions`/`--missions` nếu cần.
- **`pi-memory` cần `qmd`** → `npm i -g @tobilu/qmd` ở máy mới.
- **`pi` cài global theo version Node** → đổi `nvm use`/`fnm use` làm mất lệnh `pi`;
cài lại global cho version đó.
- **Statusline icon cần Nerd Font** → xem mục font phía trên.
- **Vá `pi-footer`/`node-notifier` nằm trong `node_modules`** → chạy lại `pi-setup-patch-extensions.mjs`
sau mỗi `pi update` (riêng `node-notifier` mất vá mỗi khi `@pi-unipi/notify` được cài lại,
vì `node-notifier@^12` là ESM-only — xem mục Troubleshooting trong `docs/pi-setup-migration.md`).
- **Bản copy `pp-tmux` (tool `pp_todo`)** nạp lười `pi-farm/src/*` (thiếu package tạm thời
không giết pi, chỉ tool lỗi khi dùng) → vẫn chạy lại `pi-farm-pp-tmux-sync.mjs` sau mỗi
`pi update pi-farm`; script fail (exit 2) thay vì ghi file hỏng khi upstream đổi cấu trúc.
- **Guard cập nhật pi** nằm trong launcher `~/.pi/agent/bin/pi` (mirror `config/bin/pi`) →
nếu cài lại pi ghi đè launcher, chạy `node scripts/pi-pkg-update-guard.mjs --install`.
Sau restore, `config/bin/pi` đã có sẵn guard.

---

## Repo cá nhân

Đây là snapshot setup của một người tại một thời điểm — **không phải sản phẩm chính
thức** của pi hay package nào được liệt kê. Không kèm license; bên thứ ba theo license
của họ. Ý tưởng + script gốc: [mrgoonie/zuey-pi-setup](https://github.com/mrgoonie/zuey-pi-setup).
