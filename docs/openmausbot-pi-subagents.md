# Pi subagents hiển thị trong chat MausBot (kind="subagent")

**Vấn đề:** MausBot có sẵn hạ tầng hiển thị subagent (bảng `messages.kind="subagent"`,
badge "N subagents", danh sách mô tả/trạng thái) và engine Claude Code phát event
`subagent.started/updated/completed`. Engine `piAgent` không phát gì, nên UI trống dù
bot gọi tool `subagent` (package `pi-subagents`).

**Patch:** `scripts/patch-openmausbot-pi-subagents.mjs` (bridge nằm trong
`scripts/pi-subagents-bridge.js`) chèn một observer vào driver pi
(`chunk-*.js` chứa `let onEvent=evt=>{if(!settled2)switch(evt.type){`) và một guard
trong `finishRun` của cùng sendTurn. Observer chuyển tín hiệu pi RPC thành event
MausBot:

| Tín hiệu pi RPC | Event MausBot |
|---|---|
| `tool_execution_start/end` `toolName==="subagent"` (args label/agent/model/task, details runId/asyncId) | `subagent.started`, `subagent.completed` (sync) / giữ running (async) |
| `extension_ui_request setWidget` `widgetKey==="subagent-async"` chứa `PI_SUBAGENT_ASYNC_JSON:` | `subagent.updated` (tool/toolCount/liveText), trạng thái terminal → `subagent.completed` |
| `message_end` role `custom`, `customType==="subagent-notify"` | `subagent.completed` (status/output) |

Mỗi con = một message `kind="subagent"` với `agentId`, `parentItemId` = `toolCallId`
(để UI gắn dưới đúng tool call), `description` = label/task ngắn, `subagentType` =
agent (scout/worker...), `entries` tool. Với workflow nhiều child trong một tool call,
mỗi child step thành một message riêng dưới cùng `parentItemId`.

**Guard `finishRun`:** khi pi phát `agent_settled` lúc các subagent async còn chạy,
driver không kết thúc turn; turn giữ "running" cho tới khi con cuối xong rồi mới
`turn.completed` (nếu không, `createSubagentMessages` sẽ đánh dấu chúng `failed` ngay).
User stop / lỗi vẫn kết thúc bình thường.

## Dùng

```bash
node scripts/patch-openmausbot-pi-subagents.mjs --check
node scripts/patch-openmausbot-pi-subagents.mjs --install
systemctl --user restart openmausbot
node scripts/patch-openmausbot-pi-subagents.mjs --revert   # trả bundle gốc từ snapshot
```

Patch ghi vào bundle `dist-server/` → **mất sau mỗi `npm i -g openmausbot`**; pipeline
`juju-devops/tools/upgrade/upgrade-mausbot.sh` áp lại cả patch này (cùng pi-skills,
pi-config) trước khi restart, và rollback cũng áp lại. Snapshot pristine theo version ở
`~/.openmausbot-server/patches/pi-subagents/pristine/<version>/`.

## Kiểm chứng

Probe thật (instance tạm port 8798 dùng bản sao data để không cắt turn đang chạy):
`openmausbot run "WRM Keeper" "…gọi tool subagent hai lần async cho scout probe-a/probe-b…"`
→ `messages.db` có đúng 2 dòng `kind="subagent"`: mô tả `probe-a`/`probe-b`,
`subagentType=scout`, `status=done`, `entries` tool `bash`, `parentItemId` trùng
`toolCallId`; API `GET /api/threads/<id>/messages` trả về cả 2. Turn chờ tới khi
cả hai con xong rồi mới `completed`.
