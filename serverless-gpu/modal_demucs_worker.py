# ==============================================================================
# CineRelay: Serverless GPU Demucs Stem Separation Worker
# Framework: Modal / RunPod Serverless GPU (PyTorch CUDA + htdemucs)
# ==============================================================================

import os
import io
import time
import shutil
import tempfile
import subprocess
from pathlib import Path

# Modal deployment definition (https://modal.com)
try:
    import modal
    
    # Define custom container image with CUDA, PyTorch, FFmpeg, and Demucs
    image = (
        modal.Image.debian_slim(python_version="3.10")
        .apt_install("ffmpeg", "git", "curl")
        .pip_install(
            "fastapi[standard]",
            "numpy",
            "soundfile",
            "torch>=2.2.0",
            "torchaudio>=2.2.0",
            "demucs>=4.0.1",
            "supabase>=2.3.0",
            "requests>=2.31.0",
            "pydantic>=2.0.0"
        )
        # Pre-download htdemucs weights into container layer to eliminate cold-start download delay
        .run_commands(
            "python -c 'import demucs.pretrained; demucs.pretrained.get_model(\"htdemucs\")'"
        )
    )

    app = modal.App(name="cinerelay-demucs-stem-separator", image=image)
except ImportError:
    app = None


def separate_stems_gpu(
    track_id: str,
    full_audio_url: str,
    supabase_url: str,
    service_role_key: str,
    callback_url: str = None
) -> dict:
    """
    Downloads full audio, performs Demucs htdemucs 2-stem separation on GPU,
    uploads vocals.mp3 and instrumental.mp3 to Supabase Storage, and updates public.tracks.
    """
    start_time = time.time()
    print(f"🚀 [Demucs Worker] Starting stem separation for track {track_id}")

    import requests
    from supabase import create_client, Client

    supabase: Client = create_client(supabase_url, service_role_key)

    with tempfile.TemporaryDirectory() as tmp_dir:
        input_audio_path = os.path.join(tmp_dir, "full_audio.mp3")
        output_dir = os.path.join(tmp_dir, "separated")
        os.makedirs(output_dir, exist_ok=True)

        # 1. Download full audio from Supabase
        print(f"📥 Downloading audio from {full_audio_url}...")
        res = requests.get(full_audio_url, stream=True)
        res.raise_for_status()
        with open(input_audio_path, "wb") as f:
            for chunk in res.iter_content(chunk_size=8192):
                f.write(chunk)

        # 2. Run Demucs htdemucs 2-stem separation
        # Demucs outputs: vocals.wav and no_vocals.wav (instrumental)
        print("⚡ Running Demucs htdemucs on GPU...")
        cmd = [
            "demucs",
            "--two-stems=vocals",
            "-n", "htdemucs",
            "--mp3",
            "--mp3-bitrate", "320",
            "-o", output_dir,
            input_audio_path
        ]
        
        result = subprocess.run(cmd, capture_output=True, text=True)
        if result.returncode != 0:
            error_msg = f"Demucs separation failed: {result.stderr}"
            print(f"❌ {error_msg}")
            supabase.table("tracks").update({
                "status": "failed",
                "error_message": error_msg
            }).eq("id", track_id).execute()
            return {"success": False, "error": error_msg}

        # Demucs output folder structure: output_dir/htdemucs/full_audio/
        stems_dir = os.path.join(output_dir, "htdemucs", "full_audio")
        vocals_file = os.path.join(stems_dir, "vocals.mp3")
        no_vocals_file = os.path.join(stems_dir, "no_vocals.mp3")

        if not os.path.exists(vocals_file) or not os.path.exists(no_vocals_file):
            # Fallback search if filenames vary slightly
            for root, _, files in os.walk(output_dir):
                for file in files:
                    if "vocals.mp3" in file and "no_vocals" not in file:
                        vocals_file = os.path.join(root, file)
                    elif "no_vocals.mp3" in file or "instrumental.mp3" in file:
                        no_vocals_file = os.path.join(root, file)

        # 3. Upload separated stems to Supabase Storage
        vocals_storage_path = f"tracks/{track_id}/vocals.mp3"
        instrumental_storage_path = f"tracks/{track_id}/instrumental.mp3"

        print(f"📤 Uploading vocals stem to {vocals_storage_path}...")
        with open(vocals_file, "rb") as f:
            supabase.storage.from_("story-media").upload(
                vocals_storage_path,
                f.read(),
                {"content-type": "audio/mpeg", "upsert": "true"}
            )

        print(f"📤 Uploading instrumental stem to {instrumental_storage_path}...")
        with open(no_vocals_file, "rb") as f:
            supabase.storage.from_("story-media").upload(
                instrumental_storage_path,
                f.read(),
                {"content-type": "audio/mpeg", "upsert": "true"}
            )

        # Get public URLs
        vocals_url = supabase.storage.from_("story-media").get_public_url(vocals_storage_path)
        instrumental_url = supabase.storage.from_("story-media").get_public_url(instrumental_storage_path)

        processing_time = round(time.time() - start_time, 2)
        print(f"✅ Stem separation completed in {processing_time}s!")

        # 4. Update public.tracks status to 'ready'
        update_data = {
            "status": "ready",
            "vocals_path": vocals_url,
            "instrumental_path": instrumental_url,
            "metadata": {
                "model": "htdemucs",
                "two_stems": True,
                "bitrate": "320k",
                "processing_time_seconds": processing_time
            }
        }
        supabase.table("tracks").update(update_data).eq("id", track_id).execute()

        # 5. Notify Callback URL if present
        if callback_url:
            try:
                requests.post(callback_url, json={
                    "track_id": track_id,
                    "status": "ready",
                    "vocals_url": vocals_url,
                    "instrumental_url": instrumental_url,
                    "processing_time": processing_time
                }, timeout=10)
            except Exception as e:
                print(f"⚠️ Callback warning: {e}")

        return {
            "success": True,
            "track_id": track_id,
            "vocals_url": vocals_url,
            "instrumental_url": instrumental_url,
            "processing_time_seconds": processing_time
        }


# Modal Webhook & Function Handlers
if app is not None:
    @app.function(
        gpu="T4",               # Fast, cost-effective serverless GPU (or A10G)
        timeout=300,
        scaledown_window=60,
        min_containers=0        # Set to 0 to avoid idle costs, or 1 to keep a warm replica
    )
    def separate_audio_task(
        track_id: str,
        full_audio_url: str,
        supabase_url: str,
        service_role_key: str,
        callback_url: str = None
    ):
        return separate_stems_gpu(
            track_id,
            full_audio_url,
            supabase_url,
            service_role_key,
            callback_url
        )

    @app.function()
    @modal.fastapi_endpoint(method="POST")
    def webhook_separate(data: dict):
        """
        HTTP Webhook trigger for Supabase Edge Functions.
        Payload: {
            "track_id": str,
            "audio_url" / "full_audio_url": str,
            "supabase_url": str,
            "service_role_key": str,
            "callback_url": Optional[str],
            "sync": Optional[bool]
        }
        """
        track_id = data.get("track_id")
        full_audio_url = data.get("audio_url") or data.get("full_audio_url")
        supabase_url = data.get("supabase_url") or os.environ.get("SUPABASE_URL")
        service_role_key = data.get("service_role_key") or os.environ.get("SUPABASE_SERVICE_ROLE_KEY")
        callback_url = data.get("callback_url")
        run_sync = data.get("sync", True)

        if not track_id or not full_audio_url:
            return {"error": "Missing track_id or audio_url"}, 400

        if run_sync:
            # Run synchronously and return stem URLs directly
            return separate_audio_task.remote(
                track_id,
                full_audio_url,
                supabase_url,
                service_role_key,
                callback_url
            )
        else:
            # Run asynchronously on GPU worker in background
            separate_audio_task.spawn(
                track_id,
                full_audio_url,
                supabase_url,
                service_role_key,
                callback_url
            )
            return {"status": "processing", "track_id": track_id, "model": "htdemucs"}


# Standalone / RunPod Serverless Entrypoint
if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description="Demucs Stem Separation Worker")
    parser.add_argument("--track-id", required=True)
    parser.add_argument("--audio-url", required=True)
    parser.add_argument("--supabase-url", default=os.environ.get("SUPABASE_URL", ""))
    parser.add_argument("--service-key", default=os.environ.get("SUPABASE_SERVICE_ROLE_KEY", ""))
    args = parser.parse_args()

    res = separate_stems_gpu(
        args.track_id,
        args.audio_url,
        args.supabase_url,
        args.service_key
    )
    print(res)
