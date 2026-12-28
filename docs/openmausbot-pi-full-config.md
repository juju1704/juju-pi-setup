# Pi do MausBot spawn chạy thẳng `~/.pi/agent`

> Case study đầy đủ + bảng tra cứu nhanh: [journals/2026-12-20-mausbot-pi-model-switch-case-study.md](journals/2026-12-20-mausbot-pi-model-switch-case-study.md).

Mỗi lượt pi, OpenMausBot tạo folder riêng `providers/pi-own/<id>/agent` (`ownPiAgentDir()`),
chép whitelist 9 key của `settings.json` và chỉ symlink `auth.json` + `bin`. Pi trong MausBot
vì thế không phải pi ở terminal: thiếu `defaultTools: ["+codemode"]`, `codemode: {mode:"only"}`,
33 npm package, extensions, skills, `APPEND_SYSTEM.md`, `mcp.json`, `thinkingBudgets`, `compaction`.

`ownPiAgentDir()` trả `null` là trạng thái MausBot **đã hỗ trợ sẵn** (nó log *"turns use your own
~/.pi/agent"*). Script `scripts/patch-openmausbot-pi-config.mjs` chèn `return null` ngay đầu hàm,
nên lượt pi được spawn **không** kèm `PI_CODING_AGENT_DIR` và dùng đúng config terminal. Không
copy, không symlink, không có gì phải refresh. Lượt pi đó đi qua launcher
`~/.pi/agent/bin/pi` có `pi-pkg-update-guard` — `pi update/install/remove` giữ lock độc quyền
và báo bot đang working, turn mới chờ lock xong mới chạy (xem [`README.md`](../README.md)
mục `pi-pkg-update-guard.mjs`).

## Vì sao không symlink/copy `~/.pi/agent` vào pi-own

Bản trước của script này symlink 36 entry của `~/.pi/agent` vào pi-own. Nó làm **mọi turn hỏng**:

- pi lấy lock `auth.json`, `trust.json`, `models-store.json` bằng `mkdir(<path>.lock)`.
- Qua symlink, lần ghi đó rơi ra ngoài folder mà bot box mount writable → `EROFS`.
- pi chết ngay sau khi nạp extension, **trước** khi gửi prompt: session jsonl có
  `messageCount: 0`, journal ghi `[omb-turn] ... failed: unknown`, kèm
  `title generation: model-unavailable`.

Sự cố 2026-12-20: patch `--install` chạy 13:15, turn cuối chạy được là turn bắt đầu 13:05 (code
cũ trong RAM); từ 13:21 mọi turn của Chef fail. Copy thật thì tránh được lock, nhưng tốn ~480 MB
(`npm`) cho mỗi instance và phải refresh sau mỗi lần đổi package — không đáng so với việc dùng
chính `~/.pi/agent`.

## Dùng

```bash
node scripts/patch-openmausbot-pi-config.mjs --check    # xem trạng thái, không sửa
node scripts/patch-openmausbot-pi-config.mjs --install  # vá bundle, cần restart
node scripts/patch-openmausbot-pi-config.mjs --revert   # trả bundle gốc từ snapshot
```

Patch ghi trực tiếp vào `dist-server/`, nên **mất sau mỗi lần `npm i -g openmausbot`**: chạy lại
`--check` → `--install` → `systemctl --user restart openmausbot` → gửi thử một turn thật và xem
`journalctl --user -u openmausbot -f`.

Folder `providers/pi-own/*/agent` cũ trở thành vô dụng sau patch; để nguyên cũng không ảnh hưởng.

## Đánh đổi

MausBot không còn inject model riêng vào `models.json` của pi-own, nên **mọi bot engine `pi` chạy
model mặc định của `~/.pi/agent`** (`defaultProvider`/`defaultModel`) và dùng chung danh sách
provider. Muốn bot dùng model khác thì đổi ở `~/.pi/agent`, hoặc bỏ patch này và quay lại pi-own
(chấp nhận phần config bị lọc).

## Kiểm chứng 2026-12-20

- `--check`: `1 pending` cho edit `pi turns use the terminal ~/.pi/agent`; 2 edit cũ báo
  `already` (dead code, vô hại).
- Vá thử trên bản copy `dist-server` (33 MB): `node --check` chunk sau vá exit 0;
  `ownPiAgentDir` bắt đầu bằng `try{return null/*omb-pi-terminal-agent*/;`.
- Chưa áp lên bản cài đang chạy: sandbox của agent chỉ đọc `~/.nvm/.../node_modules`, nên
  `--install` + restart phải chạy từ terminal người dùng.

## Fallback 3 tầng: mọi đích phải được khai trong `models.json`

Sự cố cùng ngày còn một nguyên nhân thứ hai: Chef bị pin vào
`qwen-token-plan-individual/deepseek-v4.1-flash-1017`, và rule fallback tầng 3 cũng trỏ vào
provider đó — nhưng `qwen-token-plan-individual` **chưa bao giờ nằm trong `models.json`**, nó chỉ
có trong `models-store.json` (catalog cache pi fetch về). Cache bị prune là provider biến mất,
turn chết với `model not found` / *Pi did not confirm the selected model*.

Đã xử lý ở repo `juju-pi-setup`: script `scripts/pi-sync-qwen-provider.mjs` khai báo provider
tường minh vào `models.json` (đọc metadata từ cache, ghi baseUrl/api/compat + 4 model dùng thật:
`deepseek-v4.1-flash`, `deepseek-v4.1-flash-1017`, `deepseek-v4-pro`, `qwen4-max`). Key không ghi
vào file — pi lấy credential của provider từ `auth.json`. Mirror `config/models.json` đã cập nhật
và đã đồng bộ luôn phần drift `litellm` → `daohp` trong `config/model-fallback/config.json`.

Trên máy này hai việc còn phải chạy từ terminal (agent bị sandbox read-only với `~/.pi/agent`):

```bash
cd ~/juju-projects/repo/juju-pi-setup
node scripts/pi-sync-qwen-provider.mjs          # ghi provider vào ~/.pi/agent/models.json

cd ~/juju-projects/repo/juju-mausbot-setup
node scripts/patch-openmausbot-pi-config.mjs --install
systemctl --user restart openmausbot
```

## Switch model từ MausBot hỏng vì pi-advisor-flow (2026-12-20 chiều)

**Triệu chứng.** Sau patch full-config, chọn model khác default trong MausBot
(ví dụ `opencode-go/deepseek-v4.1-flash` hoặc `qwen-token-plan-individual/qwen4-max`)
thì turn chết ngay sau ~12 s với notice *Pi did not confirm the selected model*;
journal ghi `failed: unknown` + `title generation: model-unavailable`, không prompt nào
được gửi. Chọn đúng default `daohp/opencode-go/deepseek-v4.1-flash` thì chạy bình thường.

**Cơ chế.** MausBot spawn pi kèm `--provider <p> --model <m>` (tách `modelSelection`
ở slash đầu), rồi gọi `get_state` và so khớp: model pi báo khác model đã chọn →
`RuntimeNoticeError("Pi did not confirm the selected model")` (hàm `openSession`,
`chunk-A5QWHHEA.js`). pi-advisor-flow với `alwaysOn: true` trong `~/.pi/agent/advisor.json`
đè model session lúc khởi động: đầu tiên là model scout (probe thấy
`opencode-go/claude-haiku-5-5`), rồi tới executor `daohp/opencode-go/deepseek-v4.1-flash`,
kèm thinking hạ xuống `executorEffort: low` (chuỗi high→low trong native log).
Cờ `--model` bị vô hiệu hoá.

Trước patch, pi-own chỉ có settings whitelist 9 key, không packages → advisor-flow
không nạp nên switch model chạy được. Sau patch, đủ 33 package nạp theo terminal,
advisor-flow bật `alwaysOn` → mọi lựa chọn khác default đều fail.

**Bằng chứng** (probe `PI_CODING_AGENT_DIR=/tmp/...`, pi 1.10.0, `--mode rpc`, `get_state`):

- Settings tối thiểu, hoặc đủ package nhưng **không** `advisor.json` → pi xác nhận đúng
  model yêu cầu (cả thread mới lẫn resume `--session`; `enabledModels` không chặn cờ CLI).
- Thêm `advisor.json` với `alwaysOn: true` → `get_state` trả model khác model yêu cầu.
- `alwaysOn: false` → `get_state` trả đúng `qwen-token-plan-individual/qwen4-max`.

**Fix khuyên dùng (đã kiểm chứng bằng probe).** Bỏ khoá `executor` và `executorEffort`
khỏi `~/.pi/agent/advisor.json`, giữ `alwaysOn: true`. Theo doc cấu hình của
pi-advisor-flow: không có `executor` thì "Executor là model hiện tại của session",
extension không đổi model; advisor vẫn được hỏi qua `ask_advisor`/gates. Probe:
chọn `opencode-go/deepseek-v4.1-flash` và `qwen-token-plan-individual/qwen4-max`
đều được pi xác nhận đúng, thinking không bị hạ. Chạy từ terminal (sandbox của
agent read-only với `~/.pi/agent`):

```bash
node -e "const fs=require('fs'),f=process.env.HOME+'/.pi/agent/advisor.json';const j=JSON.parse(fs.readFileSync(f,'utf8'));delete j.executor;delete j.executorEffort;fs.writeFileSync(f,JSON.stringify(j,null,2)+'\n')"
```

Không cần restart openmausbot — mỗi lượt pi đọc `advisor.json` mới. Đánh đổi:
terminal không còn ép executor về `daohp` — executor là model đang chạy; khi session
chạy đúng model advisor (`qwen4-max`) thì lượt hỏi advisor bị bỏ qua (rule same-model,
`advisorDisableSameModel` mặc định true).

**Phương án khác** (chưa áp):

- `alwaysOn: false` — tắt auto-activation; advisor thành opt-in từng phiên.
- `"advisorActivation": "session"` — giữ `alwaysOn` nhưng session mới bắt đầu ở trạng
  thái tắt; bật bằng `/advisor` trong terminal, MausBot không bao giờ bật nên không đè.
- Package thay thế thuần tool-call (không có khái niệm executor, không đè model):
  `pi-advisor` (RimuruW) hoặc `@hk_net/pi-advisor` — đánh đổi là mất gates/loop-detection/
  budget/scout của advisor-flow.
- Patch MausBot thêm env `PI_SUBAGENT_CHILD=1` khi spawn pi: advisor-flow chính thức
  giữ model host chọn cho child — giữ nguyên mọi thứ nhưng phải vá bundle và chạy lại
  sau mỗi lần `npm i -g openmausbot`.
Cùng lượt đã sửa mirror `config/advisor.json` của `juju-pi-setup` bị drift
(`executor`/`advisorFallbackModel` còn ghi `litellm/...` trong khi bản sống là `daohp/...`).

**Đã áp 2026-12-20 ~16:25 UTC**: bỏ `executor` + `executorEffort` khỏi
`~/.pi/agent/advisor.json` (giữ `alwaysOn: true`, advisor
`qwen-token-plan-individual/qwen4-max`). Probe lại với chính file config thật:
cả ba model `opencode-go/deepseek-v4.1-flash`, `qwen-token-plan-individual/qwen4-max`,
`daohp/opencode-go/deepseek-v4.1-flash` đều được pi xác nhận đúng qua `get_state`.
Mirror `juju-pi-setup/config/advisor.json` đã đồng bộ bản mới. Không cần restart
openmausbot; kiểm chứng thực tế bằng cách chọn model khác default trong MausBot
và gửi một turn.

## opencode-go 404: block provider trong models.json đè baseUrl catalog (2026-12-20 tối)

**Triệu chứng.** Sau fix advisor, chọn model đã được pi xác nhận đúng (`get_state`
khớp, prompt gửi đi) nhưng turn chết ngay với `failed: not_found`,
`errorMessage: "404 status code (no body)"`; `title generation: model-unavailable`
vẫn còn.

**Nguyên nhân.** Block `opencode-go` trong `models.json` (có từ commit cũ, không phải
do phiên 2026-12-20 tạo) khai `baseUrl: https://opencode.ai/zen/go/v1`, `models: []`.
pi lấy api theo từng model trong catalog nhưng **baseUrl cấp provider đè baseUrl
từng model**. Catalog hiện tại của opencode.ai có 2 mặt API: `qwen4-max` chạy
`anthropic-messages` tại `/inference/go/anthropic`, các model deepseek chạy
`openai-completions` tại `/inference/go/openai/v1`. Ghép `anthropic-messages` +
`zen/go/v1` → POST sai path → 404.

**Probe.** Có block → `get_state` trả baseUrl `zen/go/v1` (tái hiện đúng tổ hợp 404).
Bỏ block → `qwen4-max` về `/inference/go/anthropic`, `deepseek-v4.1-flash` về
`/inference/go/openai/v1`.

**Fix đã áp ~17:40 UTC**: xoá block `opencode-go` khỏi `~/.pi/agent/models.json`.
opencode-go là provider pi biết sẵn (catalog tự fetch), không cần khai báo tường
minh như provider custom `qwen-token-plan-individual`. Mirror
`juju-pi-setup/config/models.json` đã đồng bộ. Probe lại cả 4 model
(`opencode-go/qwen4-max`, `opencode-go/deepseek-v4.1-flash`, `daohp/...`,
`qwen-token-plan-individual/qwen4-max`) đều đúng api + baseUrl.

**Bài học.** Với provider pi nhận diện sẵn, đừng khai baseUrl cấp provider trong
`models.json` trừ khi cố tình: nó đè baseUrl từng model của catalog, mà catalog có
thể nhiều mặt API (openai + anthropic) không một baseUrl nào phủ đúng.

## Lỗi thứ ba: pi-session-recap crash khi resume lạnh trong RPC (2026-12-20 tối)

`pi process exited before replying` ~11 s sau spawn, chỉ xảy ra khi resume lạnh
session cũ (thread warm bình thường): `@tmustier/pi-session-recap` `showRecap` đọc
`tui.children[0]` khi RPC không có TUI → TypeError giết pi. Mausbot Keeper tìm ra
và vá (patch thứ 5, `juju-pi-setup/scripts/pi-setup-patch-extensions.mjs`); phiên
này kiểm chứng độc lập bằng probe resume session Herdapp 2.15 MB (pi sống 30 s,
`get_state` đúng, không TypeError) và turn retry thật thành công. Chi tiết + đính
chính giả thuyết OOM: xem case study trong `docs/journals/`.
