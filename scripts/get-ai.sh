#!/bin/bash
# Downloads the AI engine and model once. This is the only step that uses the internet.
# "get-ai.sh careful" adds the larger, slower AI.
# Every file is pinned to one version and checked before it is used.
set -euo pipefail

home="$HOME/Library/Application Support/Homebody"
mkdir -p "$home/engine" "$home/models"
chmod 700 "$home"

engine_version="b12939"
engine_url="https://github.com/ggml-org/llama.cpp/releases/download/$engine_version/llama-$engine_version-bin-macos-arm64.tar.gz"
engine_sha="040040768b96fb282c6529b8df45d4b09e63bfb94e895d550c2ef1bf3143a917"

hub="https://huggingface.co/unsloth"
case "${1:-quick}" in
  quick) # Qwen3.5 4B
    label="AI model, quick (2.7 GB)"; vision_label="Image reader (0.7 GB)"; needed=5
    model_file="$home/models/quick.gguf"; vision_file="$home/models/quick-vision.gguf"
    model_url="$hub/Qwen3.5-4B-GGUF/resolve/e87f176479d0855a907a41277aca2f8ee7a09523/Qwen3.5-4B-Q4_K_M.gguf"
    model_sha="00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4"
    vision_url="$hub/Qwen3.5-4B-GGUF/resolve/e87f176479d0855a907a41277aca2f8ee7a09523/mmproj-F16.gguf"
    vision_sha="cd88edcf8d031894960bb0c9c5b9b7e1fea6ebee02b9f7ce925a00d12891f864" ;;
  careful) # Qwen3.5 9B
    label="AI model, careful (5.7 GB)"; vision_label="Image reader (0.9 GB)"; needed=9
    model_file="$home/models/model.gguf"; vision_file="$home/models/vision.gguf"
    model_url="$hub/Qwen3.5-9B-GGUF/resolve/3885219b6810b007914f3a7950a8d1b469d598a5/Qwen3.5-9B-Q4_K_M.gguf"
    model_sha="03b74727a860a56338e042c4420bb3f04b2fec5734175f4cb9fa853daf52b7e8"
    vision_url="$hub/Qwen3.5-9B-GGUF/resolve/3885219b6810b007914f3a7950a8d1b469d598a5/mmproj-F16.gguf"
    vision_sha="f70dc3509053962b0d0d3ee8a7eacebf5d60aa560cad78254ae8698516ae029f" ;;
  *) echo "Choose quick or careful."; exit 1 ;;
esac

matches() { [ "$(shasum -a 256 "$1" | cut -d ' ' -f 1)" = "$2" ]; }

# fetch <what> <url> <checksum> <file>
fetch() {
  local what="$1" url="$2" sha="$3" file="$4" try
  if [ -f "$file" ] && [ "$(cat "$file.checked" 2>/dev/null || true)" = "$sha" ]; then
    echo "$what: already here."
    return
  fi
  if [ -f "$file.part" ] && [ "$(cat "$file.part.for" 2>/dev/null || true)" != "$sha" ]; then rm -f "$file.part"; fi
  echo "$sha" > "$file.part.for"
  echo "$what: downloading"
  for try in 1 2 3 4 5 6 7 8 9 10 11 12; do
    # -C - carries on from where the last try stopped
    if curl --fail --location --connect-timeout 20 --speed-limit 1000 --speed-time 60 --progress-bar -C - -o "$file.part" "$url"; then break; fi
    if [ -f "$file.part" ] && matches "$file.part" "$sha"; then break; fi
    if [ "$try" = 12 ]; then
      echo "The download keeps stopping. Check your internet and run this again. It will carry on from here."
      exit 1
    fi
    echo "The connection dropped. Trying again in 5 seconds."
    sleep 5
  done
  echo "$what: checking"
  if ! matches "$file.part" "$sha"; then
    rm -f "$file.part" "$file.part.for"
    echo "This file is not the one Homebody expects, so it was deleted. Run this again."
    exit 1
  fi
  mv "$file.part" "$file"
  rm -f "$file.part.for"
  echo "$sha" > "$file.checked"
}

missing=0
[ -f "$model_file" ] || missing=$needed
free=$(( $(df -k "$home" | tail -1 | awk '{print $4}') / 1048576 ))
if [ "$free" -lt "$missing" ] && [ ! -f "$model_file.part" ]; then
  echo "Homebody needs about $needed GB of free space for the AI, and this Mac has $free GB free. Make some room, then run this again."
  exit 1
fi

fetch "Engine (16 MB)" "$engine_url" "$engine_sha" "$home/engine.tar.gz"
if [ "$(cat "$home/engine/version" 2>/dev/null || true)" != "$engine_version" ]; then
  rm -rf "$home/engine.new"
  mkdir -p "$home/engine.new"
  tar -xzf "$home/engine.tar.gz" -C "$home/engine.new" --strip-components 1
  chmod +x "$home/engine.new/llama-server"
  echo "$engine_version" > "$home/engine.new/version"
  rm -rf "$home/engine"
  mv "$home/engine.new" "$home/engine"
fi
fetch "$vision_label" "$vision_url" "$vision_sha" "$vision_file"
fetch "$label" "$model_url" "$model_sha" "$model_file"
echo "The AI is ready. Homebody does not need the internet any more."
