# 2026-12-20 — Case study: MausBot switch model pi chết (advisor đè model + baseUrl 404)

## TL;DR — tra cứu nhanh

| Triệu chứng (journal / UI) | Nguyên nhân | Fix |
|---|---|---|
| Notice *Pi did not confirm the selected model*; turn chết ~12 s, `failed: unknown`; `get_state` luôn trả model default dù chọn model khác | pi-advisor-flow `alwaysOn: true` + khoá `executor` trong `~/.pi/agent/advisor.json`: extension khôi phục executor lúc khởi động, đè cờ `--provider/--model` | Bỏ `executor` + `executorEffort` khỏi `advisor.json`, giữ `alwaysOn` (executor = model session) |
| Model xác nhận đúng, prompt đã gửi, nhưng `failed: not_found`, `errorMessage: 404 status code (no body)` | baseUrl cấp provider trong `models.json` đè baseUrl từng model của catalog; block `opencode-go` khai `zen/go/v1` cũ | Xoá block provider native (`opencode-go`) khỏi `models.json` — pi tự dùng catalog |
| `title generation: model-unavailable` | Cùng đường 404 opencode-go (title generation gọi model rẻ của opencode-go) | Hết theo fix 404 |
| `pi process exited before replying` (~11 s, stderr không có dòng `Error:`), xảy ra khi **resume lạnh session cũ** (thread warm thì bình thường) | `@tmustier/pi-session-recap` `showRecap` đọc `tui.children[0]` lúc RPC (tui undefined) → TypeError giết pi | Patch thứ 5 trong `juju-pi-setup/scripts/pi-setup-patch-extensions.mjs` (guard `tui?.children` + `!process.stdout.isTTY`) — Mausbot Keeper áp 2026-12-20 |
| Mọi turn `failed: unknown`, session jsonl `messageCount: 0`, EROFS | Cách cũ symlink `~/.pi/agent` vào pi-own (trước 2026-12-20) | Patch `ownPiAgentDir() = null`, không symlink/copy |

Cả hai fix đầu **không cần restart openmausbot** — mỗi lượt pi đọc config mới.

## Bối cảnh

- Sau patch full-config (`scripts/patch-openmausbot-pi-config.mjs`, xem
  `docs/openmausbot-pi-full-config.md`), pi do MausBot spawn chạy thẳng `~/.pi/agent`
  với đủ 33 package. Mọi lượt chọn model khác default đều chết.
- Hai tầng lỗi nối tiếp nhau, fix tầng 1 mới lộ tầng 2:
  1. **Handshake**: MausBot so model pi báo qua `get_state` với model đã chọn.
  2. **Provider call**: model đúng nhưng endpoint sai → 404.
- Cấu hình liên quan: `advisor.json` (pi-advisor-flow 0.19.0), `models.json`,
  catalog `models-store.json` (pi tự fetch từ opencode.ai).

## Nguyên nhân 1 — advisor-flow khôi phục executor

- MausBot spawn pi kèm `--provider <p> --model <m>` (tách `modelSelection` ở slash
  đầu, `splitPiModel`), rồi `openSession` so `get_state` ≠ model chọn →
  `RuntimeNoticeError("Pi did not confirm the selected model")`.
- `alwaysOn: true` + `executor` cấu hình → doc chính thức: "Pi restores the
  configured Executor" cho mọi session mới/resume/fork. Cờ CLI bị đè. Dấu hiệu
  phụ: thinking bị hạ về `executorEffort` (chuỗi high→low trong native log).
- Không có `executor` → "Executor is the current Pi session model", không đổi model.
- Probe kiểm chứng: có `executor` → get_state trả model khác; bỏ `executor` →
  trả đúng model yêu cầu (cả thread mới lẫn resume `--session`).
- Phương án khác (chưa áp): `advisorActivation: "session"` (opt-in `/advisor`);
  package thuần tool `pi-advisor` / `@hk_net/pi-advisor`; env `PI_SUBAGENT_CHILD=1`
  (advisor-flow giữ model host chọn — cần patch MausBot).
- Lưu ý: `advisorDisableSameModel` mặc định true — session chạy đúng model advisor
  thì lượt hỏi advisor bị skip (đúng thiết kế).

## Nguyên nhân 2 — baseUrl cấp provider đè catalog

- Block `opencode-go` trong `models.json` (tàn dư commit cũ):
  `baseUrl: https://opencode.ai/zen/go/v1`, `api: openai-completions`, `models: []`.
- pi merge: **api lấy theo từng model trong catalog, nhưng baseUrl cấp provider đè
  baseUrl từng model**. Catalog opencode.ai hiện tại có 2 mặt API:
  - `qwen4-max`: `anthropic-messages` @ `https://opencode.ai/inference/go/anthropic`
  - deepseek: `openai-completions` @ `https://opencode.ai/inference/go/openai/v1`
- Ghép `anthropic-messages` + `zen/go/v1` → POST sai path → **404 no body**.
- Fix: xoá block `opencode-go`. Provider pi biết sẵn, catalog tự fetch — không cần
  khai báo tường minh. Probe lại: cả 2 mặt API về đúng baseUrl.


## Nguyên nhân 3 — pi-session-recap crash trong RPC (Mausbot Keeper tìm ra)

- `showRecap` đọc `tui.children[0]`; chế độ RPC/headless `tui` undefined →
  `TypeError: Cannot read properties of undefined (reading 'children')` → pi chết.
  Recap chạy khi **reopen session có lịch sử** — nên chỉ turn resume lạnh mới chết;
  process warm kept thì không recap nên bình thường.
- Chữ ký khớp: stderr bắt đầu bằng `TypeError:` chứ không `Error: ` →
  `launchFailure` không trích được → báo chung `pi process exited before replying`;
  chết ~11 s sau spawn, ngay sau khi extension nạp xong.
- Bằng chứng Herdapp Keeper: turn 18:19 (warm) thành công; 18:24
  `launch contract changed: stable` đóng kept → spawn lạnh + `--session` → chết 2 lần.
- Fix (Mausbot Keeper): patch thứ 5 trong `pi-setup-patch-extensions.mjs` —
  `tui?.children[0]`, rơi về nhánh widget an toàn khi RPC; thêm guard
  `!process.stdout.isTTY` để không draft recap/gọi model khi không TTY.
- Kiểm chứng độc lập (phiên này): probe resume đúng session Herdapp 2.15 MB với
  full config — pi sống 30 s, `get_state` trả đúng model, stderr sạch, không
  TypeError. Turn retry 01:35:05 local thành công thật (xong 01:35:59).
- **Đính chính giả thuyết OOM ban đầu**: `memory.events oom_kill=2` là counter
  tích luỹ, không timestamp — không đủ căn cứ quy cho OOM. TypeError khớp chữ ký
  hơn. Đã nâng `MemoryMax 8→12G`, `MemoryHigh 6→10G`, `TasksMax 512→1024`
  (`systemctl --user set-property`, không restart) — giữ làm headroom cho
  full-config (warning 441/512 processes là thật), không phải fix lỗi này.
- Hiện tượng "Chef chặn bot con" thực chất là: turn bot con fail → MausBot tự
  retry 1 lần → vẫn fail → incident report gửi Chef (Chief of Staff) → Chef giao
  Mausbot Keeper điều tra. Chef không chặn gì cả.

## Kỹ thuật chẩn đoán (tái sử dụng)

1. **Native RPC log**: `~/.openmausbot-server/native/<threadId>.ndjson` — mỗi frame
   `get_state` response cho biết model pi THẬT SỰ chạy; so với `modelSelection`
   của thread (API hoặc `bots.json`). Prompt có được gửi không phân biệt lỗi
   handshake vs lỗi provider.
2. **Journal**: `journalctl --user -u openmausbot | grep omb-turn` —
   `failed: unknown` (handshake/launch) vs `failed: not_found` (provider 404).
3. **Probe /tmp không tốn token** — pi 1.10.0, RPC, chỉ `get_state`, không prompt:
   copy `settings.json` + `models.json` (+ `advisor.json` nếu nghi advisor) vào
   `/tmp/<probe>/agent`, symlink `npm/` + `extensions/` từ `~/.pi/agent`, rồi:
   `PI_CODING_AGENT_DIR=/tmp/<probe>/agent pi --mode rpc --session-dir /tmp/<probe>/sessions --provider <p> --model <m>`;
   ghi `{"id":"1","type":"get_state"}` vào stdin, đọc response. Thiếu file nào
   thì loại trừ được nguyên nhân đó (advisor.json chính là chìa khoá phiên này).
4. **API MausBot** (cổng 8799): `GET /api/instances` (catalog UI + default),
   `GET /api/bots/<botId>/threads/<threadId>` (modelSelection của thread),
   `POST /api/turns/stop` body `{"botIds":["<botId>"]}` (dừng turn đang chạy).
5. **Bundle anchors** (0.1.212, `chunk-A5QWHHEA.js`): `openSession` (so model),
   `launchFailure` (`/model .* not found/i` → notice), `planPiLaunch` (cờ CLI),
   `splitPiModel`. Bản sạch để đọc:
   `~/.openmausbot-server/patches/pi-config/pristine/<version>/dist-server/`.

## Bẫy đã gặp (tiết kiệm thời gian lần sau)

- Sandbox agent: pi không khởi động nổi trong sandbox agent (EROFS
  `trust.json.lock`) — luôn probe qua `PI_CODING_AGENT_DIR=/tmp`. Nhưng ghi
  `advisor.json`/`models.json` trực tiếp thì được (verify read-back sau ghi).
- Hook ckignore chặn lệnh bash chứa `node_modules` → đọc bản pristine snapshot
  thay vì bundle live; đừng cố lách.
- Sandbox PID namespace: `pgrep` trong agent không thấy process pi của MausBot.
- `cp`/`ln -s` `models-store.json` bị sandbox timeout → cứ để probe pi tự fetch
  catalog từ mạng (chính xác hơn cache cũ).
- `enabledModels` chỉ lọc picker, KHÔNG chặn cờ CLI; warning
  "No models match pattern" vô hại — đừng nhầm là nguyên nhân.
- `negotiate_protocol` luôn trả "Unknown command" trên pi 1.10.0 — MausBot chấp
  nhận fallback, không phải lỗi.
- `memory.events` `oom_kill` là tích luỹ — đừng quy crash cho OOM khi chưa có timestamp; pi chết im lặng thì probe /tmp đọc stderr thật (dòng `TypeError:` không bắt đầu bằng `Error: ` nên MausBot báo chung chung).
- Title generation lỗi riêng (`model-unavailable`) nhưng cùng đường provider 404.

## Bất biến từ nay

- Không đặt `executor` trong `advisor.json` khi còn dùng MausBot switch model
  (trừ khi chấp nhận bị đè).
- Không khai baseUrl cấp provider cho provider pi biết sẵn (opencode-go, opencode)
  — catalog nhiều mặt API, một baseUrl không phủ đúng.
- Provider custom (`qwen-token-plan-individual`, `daohp`) PHẢI khai tường minh
  trong `models.json` (`scripts/pi-sync-qwen-provider.mjs` bên juju-pi-setup) —
  cache catalog có thể bị prune.
- Sau `npm i -g openmausbot`: chạy lại cả hai patch + restart
  (quy trình trong `docs/openmausbot-pi-skills.md`).

## Kiểm chứng sau fix (đã làm 2026-12-20 ~17:40 UTC)

- Probe `get_state` cả 4 model đều đúng api + baseUrl:
  `opencode-go/qwen4-max` (anthropic @ /inference/go/anthropic),
  `opencode-go/deepseek-v4.1-flash` (openai @ /inference/go/openai/v1),
  `daohp/opencode-go/deepseek-v4.1-flash` (omni.daohp.com/v1),
  `qwen-token-plan-individual/qwen4-max` (token-plan.maas.qwencloudapi.com).
- Thực tế: chọn model khác default trong MausBot, gửi turn, xem journal không còn
  `failed`/`model-unavailable`.

## File liên quan

- `docs/openmausbot-pi-full-config.md` — chẩn đoán đầy đủ + 4 phương án advisor.
- `juju-pi-setup`: `config/advisor.json`, `config/models.json` (mirror đã sync),
  `scripts/pi-sync-qwen-provider.mjs`.
- Thay đổi bản sống hôm nay: `~/.pi/agent/advisor.json` (bỏ executor/executorEffort),
  `~/.pi/agent/models.json` (bỏ block opencode-go). Chưa commit — chủ repo quyết.
