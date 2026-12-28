# pi-decision-router — env cho child agent (model tra loi thay ban khi vang mat)
# Nap tu dong: ~/.bashrc co 1 dong source file nay (them 2026-12-14).
#
# OFF mac dinh cho phien terminal tuong tac: docs/security.md cua package ghi ro
# "Use PI_DECISION_ROUTER_ENABLED=0 for an interactive run." Env explicit thang
# persisted state trong state.json va thang moi project.
# Unattended (systemd/openmausbot khong source ~/.bashrc) van ON mac dinh;
# muon bat cho mot lenh terminal: PI_DECISION_ROUTER_ENABLED=1 pi
# (hoac /decision-router-toggle trong phien, nhung lan mo sau van OFF).
#
# Child chay voi --no-extensions nen pi-model-fallback KHONG co trong child:
# router chi nhan 1 cap provider/model.

export PI_DECISION_ROUTER_ENABLED=0

# Decision router can do low thinking; bản fast chỉ có high/max nên thinking mặc định
# (low) bị nâng lên high, vừa chậm vừa đắt gấp đôi. Dùng bản thường + low.
export PI_DECISION_ROUTER_PROVIDER=opencode-go
export PI_DECISION_ROUTER_MODEL=deepseek-v4.1-flash

# Tang 1 (daohp) neu muon child dung chung gateway voi session:
# export PI_DECISION_ROUTER_PROVIDER=daohp
# export PI_DECISION_ROUTER_MODEL=opencode-go/deepseek-v4.1-flash

export PI_DECISION_ROUTER_AUDIT_LOG=/home/juju/.pi/agent/pi-decision-router/audit.jsonl
export PI_DECISION_ROUTER_TIMEOUT_MS=45000
# Giu auto compaction ON; pi-shift (@iiiokojiadbi/shift) lo phan "guoi thu" sau compact.
export PI_DECISION_ROUTER_AUTO_COMPACTION=1
