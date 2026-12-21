#!/usr/bin/env bash
set -euo pipefail
: "${LLAMA_SERVER:?Set LLAMA_SERVER to the absolute llama-server path}"
: "${MODEL_FILE:?Set MODEL_FILE to the absolute GGUF path}"
: "${TIRION_BIN:?Set TIRION_BIN to the absolute Tirion path}"
id="${SHIFT_ID:-rotating-live}"
[[ "$id" =~ ^[a-zA-Z0-9_-]{1,40}$ ]] || { echo "Invalid shift ID" >&2; exit 1; }
cd "$(dirname "$0")/.."
[[ -x "$LLAMA_SERVER" && -f "$MODEL_FILE" && -x "$TIRION_BIN" ]] || { echo "Missing executable or model" >&2; exit 1; }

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
  echo "Port 8081 already serves a model; stop it before starting this runner" >&2
  exit 1
fi

ctx="${LLAMA_CTX:-8192}"
batch="${LLAMA_BATCH:-64}"
ubatch="${LLAMA_UBATCH:-32}"
threads="${LLAMA_THREADS:-2}"
extra_args=()
if [[ -n "${LLAMA_EXTRA_ARGS:-}" ]]; then
  read -r -a extra_args <<< "$LLAMA_EXTRA_ARGS"
fi

server_log="local-logs/$id-server.log"
restart_log="local-logs/$id-restarts.jsonl"
max_restarts="${MAX_SERVER_RESTARTS:-20}"
server_pid_file="$private/llama-server.pid"
stopping_file="$private/stopping"

start_server() {
  "$LLAMA_SERVER" -m "$MODEL_FILE" --host 127.0.0.1 --port 8081 --alias local-qwen \
    --jinja -c "$ctx" -b "$batch" -ub "$ubatch" -np 1 -t "$threads" "${extra_args[@]}" \
    >> "$server_log" 2>&1 &
  local pid=$!
  echo "$pid" > "$server_pid_file"
  for attempt in $(seq 1 90); do
    if ! kill -0 "$pid" 2>/dev/null; then
      echo "Model server exited during startup (pid=$pid)" >&2
      return 1
    fi
    if curl -fsS --noproxy '*' http://127.0.0.1:8081/health >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
  done
  echo "Model server did not become healthy in 90s" >&2
  return 1
}

cleanup() {
  touch "$stopping_file"
  if [[ -n "${watchdog:-}" ]]; then
    kill "$watchdog" 2>/dev/null || true
    wait "$watchdog" 2>/dev/null || true
  fi
  if [[ -f "$server_pid_file" ]]; then
    local spid
    spid=$(cat "$server_pid_file" 2>/dev/null || true)
    if [[ -n "$spid" ]]; then
      kill "$spid" 2>/dev/null || true
      wait "$spid" 2>/dev/null || true
    fi
  fi
}
trap cleanup EXIT

start_server || exit 1

(
  restarts=0
  while [[ ! -f "$stopping_file" ]]; do
    spid=$(cat "$server_pid_file" 2>/dev/null || true)
    if [[ -n "$spid" ]] && kill -0 "$spid" 2>/dev/null; then
      sleep 2
      continue
    fi
    [[ -f "$stopping_file" ]] && break
    restarts=$((restarts + 1))
    mem_avail=$(awk '/MemAvailable:/ {print $2}' /proc/meminfo 2>/dev/null || echo 0)
    printf '{"at":"%s","event":"model_server_restart","restartCount":%d,"previousPid":"%s","memAvailableKb":%s}\n' \
      "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$restarts" "$spid" "$mem_avail" >> "$restart_log"
    echo "Watchdog: llama-server (pid=$spid) stopped; restart #$restarts (MemAvailable=${mem_avail}kB)" >&2
    if (( restarts > max_restarts )); then
      echo "Watchdog: exceeded max restarts ($max_restarts)" >&2
      break
    fi
    start_server || sleep 3
  done
) &
watchdog=$!

HOME="$private/home" TIRION_OFFLINE=1 node scripts/rotating-shift.mjs --live
