# Case study — lỗi tool lặp lại của bot Chef (2026-12-21)

## Phạm vi

Chef (bot `7a4a9589-…`) ngày 2026-12-21 có ~1.059 tool call và 68 lỗi
(riêng phiên `13:45–14:13Z` có 40 call / 15 tool error + 1 turn fail).
Không có lỗi MausBot server; toàn bộ là vòng lặp giữa tool guard, provider
và thao tác tool sai của model.

| Nhóm | Số lỗi | Nguyên nhân gốc | Fix | Kiểm chứng |
|---|---:|---|---|---|
| PRIVACY BLOCK (đọc env/devops) | 27 | Hook `privacy-block` xoá grant ngay sau lần `APPROVED:` đầu tiên (dùng-một-lần, hết hạn 15 phút). Model đặt marker sai (`APPROVED: grep ...`), hoặc đốt grant bằng lệnh probe (`ls APPROVED:...`, `head -c 1 APPROVED:...`), hoặc đọc 2 file (web.env + duongthuy web.env) mà chỉ đánh dấu 1 file, hoặc tạo `/tmp/c.env` để rồi đọc/xoá bị block. Model retry bằng marker cũ sau khi grant đã bị dùng/đã hết hạn nên bị chặn lặp lại. | Vá `~/.pi/agent/extensions/agentkit-hooks-engineer/hooks/privacy-block.cjs` bằng `scripts/pi-setup-patch-privacy-hook.mjs`: grant đã duyệt hợp lệ **4 giờ trong phiên** (marker `APPROVED:` vẫn bắt buộc mỗi lần), không hạ cấp grant đã duyệt khi block lại; thông điệp block ghi rõ đặt `APPROVED:` ngay trước từng path, không probe, không tạo file tên `.env`. Thêm luật vào `everyBotRules` của MausBot. | 5 ca test hook: bare read → exit 2 + message mới; `APPROVED:/path` → exit 0 và marker bị strip; `APPROVED:` lần 2 → exit 0 (reusable); marker trước tên lệnh → vẫn block; đọc lại không marker → block. `node --check` OK; service active, `/api/health` 200. |
| `.ckignore` / scout-block | 6 | Baseline chặn cứng `.git`, `dist`, `node_modules`… nên các lệnh chẩn đoán lành mạnh (`ls -la .git`, `grep … dist/assets`, grep bundle `openmausbot/dist-server`) bị chặn. | Tạo `~/.pi/agent/extensions/agentkit-hooks-engineer/.ckignore` liệt kê lại baseline + negation `!.git`, `!dist` (vẫn chặn `node_modules`, `build`, `target`, `coverage`…). Thêm luật prompt: không đưa `node_modules` vào bash, hạn chế đụng `.git`/`dist` toàn cây; nếu cần thì thêm `!pattern` vào `<repo>/.claude/.ckignore`. | Test hook: `ls -la .git` → exit 0; `grep -rn needle dist/assets` → exit 0; `ls node_modules` → vẫn exit 2. |
| `edit` oldText trùng | 4 | Snippet sửa ngắn xuất hiện 2 nơi trong file. | Luật `everyBotRules`: `oldText` phải khớp đúng 1 lần, kèm ngữ cảnh đủ rộng / đọc lại file trước khi sửa. | Cấu hình `everyBotRules` đã ghi vào `~/.openmausbot-server/config.json` (1.717 ký tự), service active. |
| Syntax `codemode` / `browser_eval` | 3 | Viết JS lỗi cú pháp / dùng hàm không có trong tool description. | Luật prompt: kiểm tra hàm được liệt kê của tool trước khi gọi; thử lại bằng cú pháp tối giản. | Luật đã deploy. |
| `bash` timeout truyền ms thay vì giây | 2 | Tool dùng **giây** (1–900), model truyền `60000` nên bị từ chối. | Luật prompt: timeout là giây, tối đa 900. | Luật đã deploy. |
| `bg_*` dùng task id cũ | 2 | Model tái sử dụng id đã kết thúc. | Luật prompt: chỉ dùng id trả về trong phiên hiện tại. | Luật đã deploy. |
| `ask_user_question` header >16 ký tự | 1 | Header bị giới hạn 16 ký tự. | Luật prompt: header ≤ 16 ký tự. | Luật đã deploy. |
| Browser selector không tồn tại | 7 | Model đoán selector chữ (`"Thêm tài sản"`, `.kpi-row`) thay vì đọc DOM. | Luật prompt: xác minh bằng `observe_ui`/`search_ui` trước khi click/fill/script. | Luật đã deploy. |
| `agents_coordinate_bots` sai field / threadId lạ | 1 | Truyền field không tồn tại hoặc threadId không thuộc quyền. | Luật prompt: chỉ dùng field/tài liệu công bố và threadId từ receipt/list của chính mình. | Luật đã deploy. |
| `grep` toàn bộ workspace timeout 60s | 1 | `grep -rn` trên cả `/home/juju/vietinfo-projects` khi disk bị throttle → quá 60s. | Luật prompt: giới hạn vào 1 repo/thư mục, dùng `--include` hoặc `rg`, cắt output bằng `head`. | Luật đã deploy. |
| Turn fail `read ECONNRESET` lúc 13:44:59 | 1 | Provider đóng kết nối; phần lớn lần trước được pi tự retry, lần 13:44:59 vượt quá retry. `pi-model-fallback` có bật `Connection error` → 503 nhưng regex neo cuối không khớp chuỗi `Connection error.: ...`, và không nhận `UND_ERR_SOCKET` / `other side closed`, nên các lỗi đó không đổi provider. Ở 13:44:59 model_change sang daohp đã xảy ra nhưng turn vẫn bị đánh dấu failed. | Vá `pi-model-fallback` (`lib/error-status.ts`) qua `scripts/pi-setup-patch-extensions.mjs`: regex nhận `Connection error.: …` + token `UND_ERR_SOCKET` + `other side closed` → trả 503 để fallback rule `opencode-go → daohp` chạy. | Test regex: `read ECONNRESET`, `other side closed (UND_ERR_SOCKET)`, `Request timed out.: AggregateError (ETIMEDOUT)`, `terminated: read ECONNRESET` đều map 503; chuỗi lỗi khác `undefined`. Chạy lại script sau mỗi `pi update`. |

## Cách tránh từ lần 2 trở đi

Các lỗi trên là **lỗi tool-call phía model/guard**, không phải MausBot. Không có
cơ chế tự học từ lỗi tool; vì vậy fix gồm 3 chỗ:

1. **Hook/extension** (`scripts/pi-setup-patch-privacy-hook.mjs`,
   `scripts/pi-setup-patch-extensions.mjs`, `.ckignore`) — sửa hành vi để vòng
   lặp không tái diễn sau khi đã được người duyệt hoặc đã bị chặn.
2. **Prompt toàn bot** (`everyBotRules` trong `~/.openmausbot-server/config.json`)
   — dạy model cách đặt `APPROVED:` đúng vị trí, không đốt grant bằng probe,
   tránh đưa path bị `.ckignore` chặn vào bash, và các luật tool còn lại.
3. **Case study này** trong `docs/journals/` — quy trình kiểm chứng.

Chạy lại kiểm tra sau cập nhật:

```bash
node scripts/pi-setup-patch-privacy-hook.mjs --check
node scripts/pi-setup-patch-extensions.mjs --check
systemctl --user is-active openmausbot.service
```
