#!/usr/bin/env bash
set -euo pipefail
: "${LLAMA_SERVER:?Set LLAMA_SERVER to the absolute llama-server path}"
: "${MODEL_FILE:?Set MODEL_FILE to the absolute GGUF path}"
: "${TIRION_BIN:?Set TIRION_BIN to the absolute Tirion CLI path}"
id="${1:?Pass a fresh run ID}"
cd "$(dirname "$0")/.."
[[ "$id" =~ ^[a-zA-Z0-9_-]{1,64}$ ]] || { echo "Invalid ID"; exit 1; }
[[ ! -e "runs/$id" ]] || { echo "Run already exists; use a fresh ID"; exit 1; }
home=$(mktemp -d "${TMPDIR:-/tmp}/nightwatch-tirion-XXXXXX")
mkdir -p "$home/.tirion/config"
cat > "$home/.tirion/config/user-settings.toml" <<'CONFIG'
[provider_profiles.llamacpp]
authentication = { primary = { source = "none" } }
base_url = "http://127.0.0.1:8081/v1"

[model_profiles.local]
provider_profile = "llamacpp"
base_model = "local-qwen"

[roles]
build = "local"
CONFIG
chmod 600 "$home/.tirion/config/user-settings.toml"
mkdir -p local-logs
"$LLAMA_SERVER" -m "$MODEL_FILE" --host 127.0.0.1 --port 8081 --alias local-qwen --jinja -c 8192 -b 128 -ub 64 -np 1 -t 3 > "local-logs/$id-server.log" 2>&1 &
server=$!
trap 'kill "$server" 2>/dev/null || true' EXIT
ready=false
for attempt in $(seq 1 90); do
  kill -0 "$server" 2>/dev/null || { echo "Model server exited"; exit 1; }
  if curl -fsS --noproxy '*' http://127.0.0.1:8081/health >/dev/null 2>&1; then ready=true; break; fi
  sleep 1
done
[[ "$ready" == true ]] || { echo "Model server did not start"; exit 1; }
echo "Tirion session storage: $home"
HOME="$home" TIRION_OFFLINE=1 INVESTIGATOR_MODE=local REPAIR_MODE=tirion node src/cli.mjs run "$id"
