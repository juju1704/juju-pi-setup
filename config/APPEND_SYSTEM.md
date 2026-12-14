## Web fetching

- Use `web_fetch` first for any URL. It impersonates a desktop browser TLS fingerprint and returns extracted readable content, which is what gets past bot-defended pages.
- Fall back to `fetch_content` when `web_fetch` fails or returns thin or empty content, or when a page needs JavaScript rendering. Content fetched with `fetch_content` is stored for later `get_search_content` lookups.
- Use `batch_web_fetch` when one run needs several URLs; keep its `verbose` flag off.

## Sandbox (auto-permission-system)

- `bash` runs in an OS sandbox: writes inside the project cwd and `/tmp` persist; writes anywhere else can *appear* to succeed (exit 0) and are discarded. After writing outside those roots, verify with `ls`/`read`; if the file is not there, report it blocked instead of assuming success.
- Reads outside the project are denied by policy. If a tool is blocked, stop that step and say so; never retry the same path through another tool.
