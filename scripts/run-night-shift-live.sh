#!/usr/bin/env bash
set -euo pipefail
: "${LLAMA_SERVER:?Set LLAMA_SERVER to the absolute llama-server path}"
: "${MODEL_FILE:?Set MODEL_FILE to the absolute GGUF path}"
: "${TIRION_BIN:?Set TIRION_BIN to the absolute Tirion path}"
id="${1:-night-shift}"
[[ "$id" =~ ^[a-zA-Z0-9_-]{1,40}$ ]] || { echo "Invalid shift ID"; exit 1; }
cd "$(dirname "$0")/.."
[[ -x "$LLAMA_SERVER" && -f "$MODEL_FILE" && -x "$TIRION_BIN" ]] || { echo "Missing executable or model"; exit 1; }
private=$(mktemp -d "${TMPDIR:-/tmp}/nightwatch-shift-$id-XXXXXX")
mkdir -p "$private/home/.tirion/config" local-logs
chmod 700 "$private" "$private/home"
echo "Private Tirion session storage: $private" >&2
cat > "$private/home/.tirion/config/user-settings.toml" <<'CONFIG'
[provider_profiles.llamacpp]
authentication = { primary = { source = "none" } }
base_url = "http://127.0.0.1:8081/v1"

[model_profiles.local]
provider_profile = "llamacpp"
base_model = "local-qwen"

[roles]
build = "local"
CONFIG
chmod 600 "$private/home/.tirion/config/user-settings.toml"
# Refuse to attach to an already-running server on the configured port.
if curl -fsS --noproxy '*' http://127.0.0.1:8081/health >/dev/null 2>&1; then
  echo "Port 8081 already serves a model; stop it before starting this runner"
  exit 1
fi
"$LLAMA_SERVER" -m "$MODEL_FILE" --host 127.0.0.1 --port 8081 --alias local-qwen --jinja -c 8192 -b 128 -ub 64 -np 1 -t 3 >> "local-logs/$id-server.log" 2>&1 &
server=$!
trap 'kill "$server" 2>/dev/null || true' EXIT
ready=false
for attempt in $(seq 1 90); do
  kill -0 "$server" 2>/dev/null || { echo "Model server exited"; exit 1; }
  if curl -fsS --noproxy '*' http://127.0.0.1:8081/health >/dev/null 2>&1; then ready=true; break; fi
  sleep 1
done
[[ "$ready" == true ]] || { echo "Model server did not start"; exit 1; }
HOME="$private/home" TIRION_OFFLINE=1 SHIFT_MODE=live node src/shift-cli.mjs "$id"
