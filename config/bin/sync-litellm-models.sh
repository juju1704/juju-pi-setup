#!/usr/bin/env bash
# <summary>
# Merge the LiteLLM gateway model catalog into ~/.pi/agent/models.json.
# Only the "litellm" provider block is replaced; omniroute/opencode-go and any
# other provider stay untouched. The gateway lists dead models too, so each id
# is probed with a 4-token request and only 200s are kept. The gateway returns
# no model metadata, so contextWindow/maxTokens/reasoning/input are looked up
# from pi's models-store.json catalog by model basename (same opencode-go
# upstream); unknown models fall back to fixed defaults.
# Requires: curl, jq, and a LiteLLM key. The key comes from LITELLM_API_KEY when
# set, otherwise from `pi auth print-api-key --provider litellm` so that
# ~/.pi/agent/auth.json is the single source and no shell profile needs to
# export the secret.
# </summary>
set -euo pipefail

LITELLM_API_KEY="${LITELLM_API_KEY:-$(pi auth print-api-key --provider litellm)}"
: "${LITELLM_API_KEY:?missing LiteLLM key: run 'pi auth login litellm --api-key' or export LITELLM_API_KEY}"
GATEWAY="${LITELLM_URL:-https://litellm.daohp.com}"
OUT="${1:-$HOME/.pi/agent/models.json}"
STORE="${PI_MODELS_STORE:-$HOME/.pi/agent/models-store.json}"
TMP="$(mktemp)"; LIVE="$(mktemp)"
trap 'rm -f "$TMP" "$LIVE"' EXIT

IDS="$(curl -sf -m 20 -H "Authorization: Bearer $LITELLM_API_KEY" \
  "$GATEWAY/v1/models" | jq -r '.data[].id')"
LISTED="$(printf '%s\n' "$IDS" | wc -l)"

while IFS= read -r id; do
  code="$(curl -s -o /dev/null -w '%{http_code}' -m 20 \
    -X POST "$GATEWAY/v1/chat/completions" \
    -H "Authorization: Bearer $LITELLM_API_KEY" \
    -H 'Content-Type: application/json' \
    -d "{\"model\":\"$id\",\"messages\":[{\"role\":\"user\",\"content\":\"ok\"}],\"max_tokens\":4,\"stream\":false}")"
  if [ "$code" = "200" ]; then
    printf '%s\n' "$id" >> "$LIVE"
  else
    printf 'skip %s (%s)\n' "$id" "$code" >&2
  fi
done <<< "$IDS"

LIVE_IDS="$(jq -R -s 'split("\n") | map(select(length > 0))' "$LIVE")"
jq -n --slurpfile cur "$OUT" --slurpfile cat "$STORE" --argjson ids "$LIVE_IDS" '
  (($cat[0]["opencode-go"].models // []) | map({key: .id, value: .}) | from_entries) as $catalog |
  {
    "$schema": "https://pi.dev/schemas/models.schema.json",
    providers: ($cur[0].providers + {
      litellm: {
        name: "LiteLLM (shared)",
        baseUrl: "https://litellm.daohp.com/v1",
        api: "openai-completions",
        apiKey: "$LITELLM_API_KEY",
        authHeader: true,
        compat: {
          supportsStore: false,
          maxTokensField: "max_tokens"
        },
        models: ([
          $ids[] | . as $mid | ($mid | split("/") | last) as $base
          | {
              id: $mid,
              name: $base,
              reasoning: ($catalog[$base].reasoning // false),
              input: ($catalog[$base].input // ["text"]),
              cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
              contextWindow: ($catalog[$base].contextWindow // 128000),
              maxTokens: ([($catalog[$base].maxTokens // 65536), 65536] | min)
            }
        ] | sort_by(.id))
      }
    })
  }' > "$TMP"

COUNT="$(jq '.providers.litellm.models | length' "$TMP")"
[ "$COUNT" -gt 0 ] || { echo "no live models" >&2; exit 1; }
mv "$TMP" "$OUT"
trap - EXIT
echo "wrote $COUNT live litellm models (of $LISTED listed) -> $OUT"
