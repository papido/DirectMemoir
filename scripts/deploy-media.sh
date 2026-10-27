#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repo_root"

modal_python_path=""
modal_runtime_dir=""
if command -v modal >/dev/null 2>&1; then
  modal_command=(modal deploy serverless-gpu/ffmpeg_pipeline_worker.py)
elif python3 -c 'import modal' >/dev/null 2>&1; then
  modal_command=(python3 -m modal deploy serverless-gpu/ffmpeg_pipeline_worker.py)
else
  if ! command -v python3 >/dev/null 2>&1; then
    echo "Install the Modal CLI (for example, with 'brew install modal') and authenticate, then rerun." >&2
    exit 1
  fi
  modal_runtime_dir="$(mktemp -d "${TMPDIR:-/tmp}/directmemoir-modal.XXXXXX")"
  trap 'rm -rf -- "$modal_runtime_dir"' EXIT
  echo "Preparing Modal CLI in a temporary directory..."
  python3 -m pip install --quiet --target "$modal_runtime_dir" modal
  modal_python_path="$modal_runtime_dir"
  modal_command=(python3 -m modal deploy serverless-gpu/ffmpeg_pipeline_worker.py)
fi

echo "Deploying Modal FFmpeg worker..."
PYTHONPATH="${modal_python_path}${modal_python_path:+:${PYTHONPATH:-}}" \
  "${modal_command[@]}"

echo "Deploying Supabase orchestrate-media function..."
npx --yes supabase functions deploy orchestrate-media --use-api --yes

echo "Deploying Supabase micro-scene-story function..."
npx --yes supabase functions deploy micro-scene-story --use-api --yes

echo "Deploying durable background job admission..."
npx --yes supabase functions deploy background-jobs --use-api --yes

echo "Deploying Solo scene admission and feed..."
npx --yes supabase functions deploy solo-scenes --use-api --yes

echo "Deploying Supabase delete-short-movie function..."
npx --yes supabase functions deploy delete-short-movie --use-api --yes

echo "Deploying image safety and report takedown functions..."
npx --yes supabase functions deploy r2-upload-url remove-reported-media remove-reported-item delete-account delete-crew-room cleanup-expired-videos --use-api --yes

echo "Media deployments complete."
