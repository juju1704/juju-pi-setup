# Pi agent làm nguồn skill cho MausBot

OpenMausBot `0.1.209` đọc skill từ **Claude Code** (`~/.claude/skills`) nhưng không biết
**pi** (`~/.pi/agent/skills`). Script `scripts/patch-openmausbot-pi-skills.mjs` bổ sung
đúng cơ chế đó cho pi — không copy skill, không thêm bot:

| Cơ chế | Claude (có sẵn) | Pi (sau patch) |
|---|---|---|
| Nguồn skill của người dùng | `~/.claude/skills` | `~/.pi/agent/skills` + `~/.agents/skills` + các thư mục trong `~/.pi/agent/settings.json` → `skills` + `skills/` trong các pi package (`~/.pi/agent/npm/node_modules/*`) |
| Skill của bot được engine thấy | link vào `<workspace>/.claude/skills` | link vào `<workspace>/.pi/skills` |
| Skill cấp project | `.claude/skills` | `.pi/skills` |
| Nhãn trong *Bring things in → From your AI apps* | `Claude Code` | `Pi agent` |

Vì sao cần patch: bản npm chỉ ship bundle đã build (`dist-server/*.js`), không có source
trên máy. Patch sửa tại chỗ các bundle đó, giữ bản gốc ở
`~/.openmausbot-server/patches/pi-skills/pristine/<version>/` để `--revert`.

> **Đọc mục [Chạy lại khi nào](#chạy-lại-khi-nào-bắt-buộc-sau-mỗi-lần-nâng-cấp) trước khi
> nâng cấp OpenMausBot.** Mỗi lần `npm i -g openmausbot` là patch bị xoá và skill pi biến
> mất khỏi MausBot cho tới khi chạy lại. Đây là nguyên nhân sự cố 2026-12-17
> (0.1.207 → 0.1.209): không phải mất dữ liệu, chỉ là MausBot không đọc tới.

## Dùng

```bash
# xem trạng thái, không sửa gì
node scripts/patch-openmausbot-pi-skills.mjs --check

# áp patch (idempotent — chạy lại nhiều lần vẫn an toàn)
node scripts/patch-openmausbot-pi-skills.mjs --install

# trả lại bản gốc
node scripts/patch-openmausbot-pi-skills.mjs --revert

# đổi bản cài khác
node scripts/patch-openmausbot-pi-skills.mjs --install --root /duong/dan/openmausbot
```

Sau `--install` phải restart: `systemctl --user restart openmausbot`.

## Chạy lại khi nào (bắt buộc sau mỗi lần nâng cấp)

`npm i -g openmausbot` (hoặc `openmausbot` tự cập nhật) ghi đè `dist-server` và **xoá patch**.
Sau **mỗi lần** `npm i -g openmausbot` phải chạy lại:

```bash
node scripts/patch-openmausbot-pi-skills.mjs --check
node scripts/patch-openmausbot-pi-skills.mjs --install
systemctl --user restart openmausbot
```

`--check` chỉ đọc, báo `would add` cho patch còn thiếu (kể cả chuỗi patch phụ thuộc nhau,
vì `--check` mô phỏng lần lượt trong bộ nhớ), `already` cho patch đã có. Nếu báo
`problems` / exit 1 thì dừng, đọc bundle mới — không áp mù.

### Quy trình nâng cấp (làm đúng thứ tự, đừng bỏ bước 3)

1. `npm i -g openmausbot` → `openmausbot --version` xem bản mới.
2. `node scripts/patch-openmausbot-pi-skills.mjs --check` — phải thấy `would add` cho các
   edit logic (đây là dấu hiệu patch đã bị xoá, không phải lỗi).
3. `--install` rồi `systemctl --user restart openmausbot`.
4. Kiểm chứng bằng danh sách skill thật của một bot engine `pi` (Bot Settings → Skills,
   hoặc `GET /api/bots/<botId>/skills`): phải thấy lại `jj-*`, `argos-qa`,
   `daily-summary`, `juju-chef` — không tin mỗi dòng "0 pending" của script.

Nếu `--check` báo `anchor not found` / `anchor is not unique`: bản mới đã đổi code, dừng
lại và đọc `dist-server` để cập nhật anchor — **không** sửa tay vào bundle.

### Script dò anchor thay vì tên chunk

Từ bản 0.1.209, script **không hard-code tên chunk hash** nữa: mỗi edit dò file
`dist-server/**/*.js` theo một anchor nội dung ổn định qua các bản build
(`function codexSkillRoots(...)`, `function setupPaths(machine){`, `var ENGINE_PROJECT_DIRS=`,
`function removeNativeLinksForUnsafeSkillsRoot`...) và yêu cầu anchor đó khớp đúng 1 file.
Tên chunk cũ `chunk-X6AK72CP.js` / `chunk-AVDDTJ6J.js` ở 0.1.207 đã đổi thành
`chunk-4SZDSIXI.js` / `chunk-TZNNOEEM.js` ở 0.1.209; 7 patch logic giữ nguyên, không patch
nào phải bỏ. Nếu bản mới đổi code tới mức không còn điểm tương ứng, script sẽ báo
`anchor not found` hoặc `expected 1 match, found 0/2+` thay vì chèn sai chỗ.

Bản snapshot pristine để `--revert` nay lưu theo phiên bản
(`~/.openmausbot-server/patches/pi-skills/pristine/<version>/...`), nên `--revert` sau khi
nâng cấp không ghi đè bundle bản cũ lên bản mới.

## Phạm vi

- `nativeSkillFolders()` trả về thư mục skill của pi cho engine `piAgent`, bỏ qua
  `PI_CODING_AGENT_DIR` khi nó trỏ vào `providers/pi-own/` (thư mục riêng MausBot tạo cho
  lượt chạy pi, không chứa skill của người dùng).
- `NATIVE_SKILL_DIRS` (2 chỗ) thêm `.pi/skills` để skill được gán cho bot xuất hiện trong
  workspace mà pi đọc.
- `ENGINE_PROJECT_DIRS` + `PROJECT_SKILL_DIRS` thêm `.pi/skills`.
- `entrySchema.source` thêm `piAgent`; 8 file locale thêm nhãn `Pi agent`.

Không sửa: `WORKING_FOLDER_DIRS` (tính năng đọc file trong working folder), prompt template
của pi (`~/.pi/agent/prompts`) — MausBot không có khái niệm tương đương; trên máy này thư
mục đó cũng chưa tồn tại.

## Không copy skill

Patch chỉ thêm **đường dẫn**, không nhân bản file nào:

- 127 skill của pi được đọc tại chỗ `~/.pi/agent/skills/<tên>/SKILL.md` (kèm
  `references/`, `scripts/` của chính folder đó). Sửa skill bên pi là MausBot thấy ngay.
- Skill riêng của bot được **symlink** vào `<workspace>/.pi/skills/<tên>` →
  `~/.openmausbot-server/workspaces/<botId>/skills/<tên>`. Một skill, hai đường vào.
- `~/.openmausbot-server/imported-skills/` vẫn rỗng — chỉ *Bring things in → From your AI
  apps* mới copy vào thư viện dùng chung, và luồng đó không dùng cho 127 skill này.

## Thư mục skill riêng cấu hình trong pi (`settings.json`)

pi không chỉ đọc `~/.pi/agent/skills`: `~/.pi/agent/settings.json` còn có mảng `skills`
liệt kê thư mục skill của từng repo. Trên máy này (2026-12-16):

```json
"skills": [
  "/home/juju/juju-projects/repo/juju-agent-skills/skills",
  "/home/juju/juju-projects/repo/argos/skills",
  "/home/juju/juju-projects/repo/juju-daily/skills",
  "/home/juju/juju-projects/repo/juju-chef/skills"
]
```

Edit `pi configured skill dirs` đọc đúng mảng đó (`skills`, hoặc `skills.paths` /
`skills.directories` nếu pi đổi schema), đường dẫn tương đối tính theo `~/.pi/agent`, và
thêm vào danh sách nguồn skill của engine `piAgent`. Kết quả: **24 skill `jj-*` của
juju-agent-skills** (`jj-vif*`, `jj-docker`, `jj-cicd`, `jj-site-release`, `jj-ticket-spec`,
`reverse-skill`…) cùng `argos-qa`, `daily-summary`, `juju-chef` hiện trong Bot Settings →
Skills và bật mặc định như bộ `ak-*`.

Không copy file nào: vẫn đọc tại chỗ repo `juju-agent-skills`, sửa skill trong repo là
MausBot thấy ngay. Thêm thư mục mới vào `settings.json` của pi là MausBot tự có, không
phải sửa patch.

## Kiểm chứng trên máy này (2026-12-17, OpenMausBot 0.1.209)

- Nguyên nhân mất skill: nâng cấp `0.1.207 → 0.1.209` thay bundle nên patch cũ biến mất;
  `~/.pi/agent/settings.json` vẫn khai đủ 4 thư mục skill.
- Trước patch, `GET /api/bots/7a4a9589-4eec-4121-a37a-d226dde16769/skills` chỉ có 4 skill
  riêng của bot, 0 skill `jj-*`, không có `argos-qa` / `daily-summary` / `juju-chef`.
- Cập nhật script dò anchor theo nội dung, chạy `--install` → 18 edit
  (`18 changed, 0 already there, 0 pending`), `node --check` các file bundle sửa đều OK.
- Sau restart 07:53:13 UTC: `--check` → `0 changed, 18 already there, 0 pending`;
  service `active (running)`; 0 dòng lỗi trong journal từ lúc restart; `/api/health` trả
  0.1.209.
- Danh sách skill thật của bot Chef: **26 skill** từ 4 thư mục pi đã trở lại và enabled —
  23 `jj-*` (23 `SKILL.md` trong `juju-agent-skills/skills`) + `argos-qa` + `daily-summary`
  + `juju-chef`.
- Snapshot bản sạch tách theo version: `patches/pi-skills/pristine/0.1.209/`.
- Bài học: patch đúng mà không restart thì skill vẫn mất; restart mà không patch thì cũng
  mất. Luôn đủ 3 bước patch → restart → kiểm danh sách skill.

## Kiểm chứng trên máy này (2026-12-16)

~~~bash
node scripts/patch-openmausbot-pi-skills.mjs --check     # 17 already there
systemctl --user is-active openmausbot                    # active
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8799/   # 200
ls -l <workspace>/.pi/skills                              # symlink, không phải bản copy
~~~

Sau restart 04:08 UTC: Chef thấy `ak-brainstorm`, `ak-plan`, `ak-cook`… trong danh sách
skill; workspace có `.pi/skills/` với 3 skill riêng của bot.

Sau restart 09:0x UTC (bản patch 2): Chef thấy thêm 24 skill `jj-*` + `argos-qa`,
`daily-summary`, `juju-chef`; kiểm tra bằng danh sách skill của bot.

## Lưu ý vận hành

- 127 skill **bật mặc định** cho mọi bot chạy engine `pi` (Chef, Nova, Quản lý tài sản…).
  Chỉ số skill trong prompt bị cắt theo hạn mức nên một phần bị bỏ khỏi index; tắt bớt ở
  Bot Settings → Skills nếu thấy nặng.
- Prompt template của pi (`~/.pi/agent/prompts`) chưa map: MausBot không có khái niệm
  tương đương, và trên máy này thư mục đó chưa tồn tại. Lệnh `/skill:<tên>` của pi tương
  ứng `/ <tên>` trong MausBot, tự có khi skill được bật.
- Script `sync-pi-skills.sh` (cách copy từng folder của phiên trước) không còn cần; cách
  link này thay thế nó.
