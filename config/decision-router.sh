# pi-decision-router — env cho child agent (model tra loi thay ban khi vang mat)
# Nap tu dong: ~/.bashrc co 1 dong source file nay (them 2026-12-14).
#
# Pham vi: TOAN CUC (moi project ON). Tuy chinh tung project bang:
#   /decision-router-toggle   -> OFF/ON, luu theo cwd o ~/.pi/agent/pi-decision-router/state.json
# Tat han moi noi: export PI_DECISION_ROUTER_ENABLED=0
#
# Child chay voi --no-extensions nen pi-model-fallback KHONG co trong child:
# router chi nhan 1 cap provider/model.

export PI_DECISION_ROUTER_PROVIDER=opencode-go
export PI_DECISION_ROUTER_MODEL=deepseek-v4.1-flash

# Tang 1 (litellm) neu muon child dung chung gateway voi session:
# export PI_DECISION_ROUTER_PROVIDER=litellm
# export PI_DECISION_ROUTER_MODEL=opencode_go/deepseek-v4.1-flash

export PI_DECISION_ROUTER_AUDIT_LOG=/home/juju/.pi/agent/pi-decision-router/audit.jsonl
export PI_DECISION_ROUTER_TIMEOUT_MS=45000
# Giu auto compaction ON; pi-shift (@iiiokojiadbi/shift) lo phan "guoi thu" sau compact.
export PI_DECISION_ROUTER_AUTO_COMPACTION=1
