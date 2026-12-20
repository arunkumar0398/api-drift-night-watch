#!/usr/bin/env bash
set -euo pipefail
root="$RUNNER_TEMP/nightwatch-tools"
mkdir -p "$root/llama" "$root/tirion"
fetch() {
  curl --fail --location --retry 4 --retry-delay 3 "$1" -o "$2"
  echo "$3  $2" | sha256sum --check --status
}
fetch "https://github.com/ggml-org/llama.cpp/releases/download/b13465/llama-b13465-bin-ubuntu-x64.tar.gz" "$root/llama.tar.gz" "9e3aa2bfe94f6c991dda3ad4b1f5b4b73cec563123eb9b0a67d2bd0e5012d096"
fetch "https://github.com/tirioncode/tirion/releases/download/v0.5.0.983/tirion-x86_64-unknown-linux-musl.tar.gz" "$root/tirion.tar.gz" "1f6485f557e6669a2d766d57c0500490cc8fe2ecbd40a606ba7b7773d5b0529e"
fetch "https://huggingface.co/bartowski/Qwen_Qwen3-4B-Instruct-2507-GGUF/resolve/main/Qwen_Qwen3-4B-Instruct-2507-Q4_K_M.gguf?download=true" "$root/model.gguf" "2fde00ce69dd4899c70d020845e2638353015bba0fdf161b3eb965f2bca4464e"
tar -xzf "$root/llama.tar.gz" -C "$root/llama"
tar -xzf "$root/tirion.tar.gz" -C "$root/tirion"
llama=$(find "$root/llama" -type f -name llama-server -print -quit)
tirion=$(find "$root/tirion" -type f -name tirion -print -quit)
[[ -n "$llama" && -n "$tirion" ]]
chmod +x "$llama" "$tirion"
{
  echo "LLAMA_SERVER=$llama"
  echo "TIRION_BIN=$tirion"
  echo "MODEL_FILE=$root/model.gguf"
  echo "LD_LIBRARY_PATH=$(dirname "$llama"):${LD_LIBRARY_PATH:-}"
} >> "$GITHUB_ENV"
