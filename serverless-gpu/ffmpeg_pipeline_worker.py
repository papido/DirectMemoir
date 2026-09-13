# ==============================================================================
# CineRelay: Serverless FFmpeg Pipeline Worker
# Handles: Audio segmentation (10s slices), FFprobe metadata, and Master Video Stitching
# Framework: Modal / RunPod / Standalone Python with FFmpeg & FFprobe
# ==============================================================================

import os
import io
import json
import time
import shutil
import tempfile
import subprocess
from pathlib import Path

try:
    import modal

    image = (
        modal.Image.debian_slim(python_version="3.10")
        .apt_install("ffmpeg", "curl")
        .pip_install("fastapi[standard]", "requests>=2.31.0", "supabase>=2.3.0", "pydantic>=2.0.0")
    )

    app = modal.App(name="cinerelay-ffmpeg-worker", image=image)
except ImportError:
    app = None


def probe_audio_metadata(audio_file_path: str) -> dict:
    """Uses ffprobe to extract exact duration, sample rate, bitrate, and channels."""
    cmd = [
        "ffprobe",
        "-v", "quiet",
        "-print_format", "json",
        "-show_format",
        "-show_streams",
        audio_file_path
    ]
    result = subprocess.run(cmd, capture_output=True, text=True)
    if result.returncode != 0:
        return {"error": result.stderr}

    data = json.loads(result.stdout)
    fmt = data.get("format", {})
    audio_stream = next((s for s in data.get("streams", []) if s.get("codec_type") == "audio"), {})

    return {
        "duration": float(fmt.get("duration", 0)),
        "bitrate": int(fmt.get("bit_rate", 0)),
        "sample_rate": int(audio_stream.get("sample_rate", 44100)),
        "channels": int(audio_stream.get("channels", 2)),
        "codec_name": audio_stream.get("codec_name", "mp3")
    }


def slice_audio_segments(
    input_audio_url: str,
    track_id: str,
    supabase_url: str,
    service_role_key: str,
    segment_duration: int = 10
) -> list:
    """
    Downloads original MP3, probes metadata, slices into 10-second MP3 segments,
    uploads them to Supabase Storage, and inserts rows into public.audio_segments.
    """
    import requests
    from supabase import create_client, Client

    supabase: Client = create_client(supabase_url, service_role_key)

    with tempfile.TemporaryDirectory() as tmp_dir:
        input_mp3_path = os.path.join(tmp_dir, "original.mp3")

        # 1. Download original audio
        print(f"📥 Downloading original audio from {input_audio_url}...")
        resp = requests.get(input_audio_url, stream=True)
        resp.raise_for_status()
        with open(input_mp3_path, "wb") as f:
            for chunk in resp.iter_content(chunk_size=8192):
                f.write(chunk)

        # 2. Probe metadata
        metadata = probe_audio_metadata(input_mp3_path)
        total_duration = metadata.get("duration", 30.0)
        num_segments = int(total_duration // segment_duration)
        if total_duration % segment_duration > 0:
            num_segments += 1
        num_segments = max(1, num_segments)

        print(f"🎵 Audio probed: {total_duration}s, creating {num_segments} segments of {segment_duration}s each.")

        # Upload authorized master processing copy to Supabase Storage
        master_storage_path = f"tracks/{track_id}/master_audio.mp3"
        with open(input_mp3_path, "rb") as f:
            supabase.storage.from_("story-media").upload(
                master_storage_path,
                f.read(),
                {"content-type": "audio/mpeg", "upsert": "true"}
            )
        master_public_url = supabase.storage.from_("story-media").get_public_url(master_storage_path)

        segments_created = []

        # 3. Slice each 10-second segment with FFmpeg
        for i in range(num_segments):
            seg_num = i + 1
            start_sec = i * segment_duration
            end_sec = min((i + 1) * segment_duration, total_duration)
            seg_filename = f"segment_{seg_num}.mp3"
            seg_local_path = os.path.join(tmp_dir, seg_filename)

            # ffmpeg -i original.mp3 -ss START -t DURATION -c libmp3lame output.mp3
            cmd = [
                "ffmpeg", "-y",
                "-ss", str(start_sec),
                "-t", str(segment_duration),
                "-i", input_mp3_path,
                "-c:a", "libmp3lame",
                "-b:a", "320k",
                seg_local_path
            ]
            subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

            # Upload segment to Supabase Storage
            seg_storage_path = f"tracks/{track_id}/segments/{seg_filename}"
            with open(seg_local_path, "rb") as f:
                supabase.storage.from_("story-media").upload(
                    seg_storage_path,
                    f.read(),
                    {"content-type": "audio/mpeg", "upsert": "true"}
                )

            seg_public_url = supabase.storage.from_("story-media").get_public_url(seg_storage_path)

            # Insert into public.audio_segments
            segment_record = {
                "track_id": track_id,
                "segment_number": seg_num,
                "start_time": start_sec,
                "end_time": end_sec,
                "audio_segment_url": seg_public_url,
                "status": "ready"
            }
            supabase.table("audio_segments").insert(segment_record).execute()

            segments_created.append(segment_record)

        # Update tracks table with metadata and master path
        supabase.table("tracks").update({
            "full_audio_path": master_public_url,
            "duration_seconds": total_duration,
            "audio_metadata": metadata,
            "status": "ready"
        }).eq("id", track_id).execute()

        print(f"✅ Successfully sliced and saved {len(segments_created)} audio segments for track {track_id}")
        return segments_created


def stitch_master_film(
    video_clip_urls: list,
    master_audio_url: str,
    room_id: str,
    supabase_url: str,
    service_role_key: str
) -> str:
    """
    Downloads all 10-second video clips and master MP3, stitches them sequentially,
    adds master soundtrack, and uploads the final master .mp4 to Supabase Storage.
    """
    import requests
    from supabase import create_client, Client

    supabase: Client = create_client(supabase_url, service_role_key)

    with tempfile.TemporaryDirectory() as tmp_dir:
        # 1. Download video clips
        local_video_paths = []
        concat_list_file = os.path.join(tmp_dir, "concat_list.txt")

        with open(concat_list_file, "w") as list_f:
            for idx, url in enumerate(video_clip_urls):
                clip_path = os.path.join(tmp_dir, f"clip_{idx}.mp4")
                r = requests.get(url, stream=True)
                r.raise_for_status()
                with open(clip_path, "wb") as f:
                    for chunk in r.iter_content(chunk_size=8192):
                        f.write(chunk)
        # 2. Trim transition buffers (-0.8s from previous scene, +0.8s from next scene)
        # Intermediate scenes have the 9.5s camera look trimmed off the end;
        # Subsequent scenes (Scene 2+) have the initial 0.8s transition trimmed off the beginning.
        # This guarantees viewers only see smooth continuous cinematic action.
        num_clips = len(local_video_paths)
        trimmed_video_paths = []

        for idx, clip_p in enumerate(local_video_paths):
            trimmed_p = os.path.join(tmp_dir, f"trimmed_{idx}.mp4")
            
            # Determine trim range based on clip position in the sequence
            # Scene 1 (idx == 0): Start at 0.0s, cut last 0.8s (duration ~9.2s)
            # Middle Scenes (0 < idx < num_clips - 1): Skip first 0.8s, cut last 0.8s (duration ~8.4s)
            # Final Scene (idx == num_clips - 1): Skip first 0.8s, keep until end (duration ~9.2s)
            if num_clips > 1:
                if idx == 0:
                    # Clip 1: Trim off last 0.8s
                    trim_args = ["-ss", "0.0", "-t", "9.2"]
                elif idx == num_clips - 1:
                    # Last Clip: Trim off first 0.8s, play to end
                    trim_args = ["-ss", "0.8"]
                else:
                    # Middle Clip: Trim off first 0.8s and last 0.8s
                    trim_args = ["-ss", "0.8", "-t", "8.4"]
            else:
                trim_args = []

            trim_cmd = [
                "ffmpeg", "-y",
                *trim_args,
                "-i", clip_p,
                "-c:v", "libx264",
                "-preset", "fast",
                "-c:a", "aac",
                trimmed_p
            ]
            try:
                subprocess.run(trim_cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                trimmed_video_paths.append(trimmed_p)
            except Exception as trim_err:
                print(f"⚠️ Trim warning on clip {idx}, using original: {trim_err}")
                trimmed_video_paths.append(clip_p)

        with open(concat_list_file, "w") as list_f:
            for p in trimmed_video_paths:
                list_f.write(f"file '{p}'\n")

        # 3. Download master audio
        audio_path = os.path.join(tmp_dir, "master_audio.mp3")
        r_audio = requests.get(master_audio_url, stream=True)
        r_audio.raise_for_status()
        with open(audio_path, "wb") as f:
            for chunk in r_audio.iter_content(chunk_size=8192):
                f.write(chunk)

        # 4. Concatenate trimmed video clips and mux audio with FFmpeg
        final_mp4_path = os.path.join(tmp_dir, "master_film.mp4")
        concat_cmd = [
            "ffmpeg", "-y",
            "-f", "concat",
            "-safe", "0",
            "-i", concat_list_file,
            "-i", audio_path,
            "-c:v", "libx264",
            "-pix_fmt", "yuv420p",
            "-c:a", "aac",
            "-b:a", "320k",
            "-shortest",
            final_mp4_path
        ]
        subprocess.run(concat_cmd, check=True)

        # 4. Upload to Supabase Storage
        master_storage_path = f"rooms/{room_id}/master_film.mp4"
        with open(final_mp4_path, "rb") as f:
            supabase.storage.from_("story-media").upload(
                master_storage_path,
                f.read(),
                {"content-type": "video/mp4", "upsert": "true"}
            )

        master_url = supabase.storage.from_("story-media").get_public_url(master_storage_path)

        # Update room with master_video_url and completed status
        supabase.table("story_rooms").update({
            "master_video_url": master_url,
            "final_video_url": master_url,
            "status": "completed"
        }).eq("id", room_id).execute()

        print(f"🎬 [FFmpeg Stitcher] Master film rendered & uploaded: {master_url}")
        return master_url


# Modal Cloud Webhook & Entrypoint
if app is not None:
    @app.function(cpu=2.0, memory=2048, timeout=600)
    def process_song_task(input_audio_url: str, track_id: str, supabase_url: str, service_role_key: str):
        return slice_audio_segments(input_audio_url, track_id, supabase_url, service_role_key)

    @app.function(cpu=2.0, memory=4096, timeout=900)
    def stitch_film_task(video_clip_urls: list, master_audio_url: str, room_id: str, supabase_url: str, service_role_key: str):
        return stitch_master_film(video_clip_urls, master_audio_url, room_id, supabase_url, service_role_key)

    @app.function(cpu=2.0, memory=4096, timeout=900)
    @modal.fastapi_endpoint(method="POST")
    def webhook_stitch_film(data: dict):
        room_id = data.get("room_id")
        video_clip_urls = data.get("video_clip_urls", [])
        master_audio_url = data.get("master_audio_url", "")
        supabase_url = data.get("supabase_url") or os.environ.get("SUPABASE_URL", "")
        service_role_key = data.get("service_role_key") or os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")

        if not room_id or not video_clip_urls:
            return {"error": "Missing room_id or video_clip_urls"}, 400

        master_url = stitch_master_film(
            video_clip_urls,
            master_audio_url,
            room_id,
            supabase_url,
            service_role_key
        )
        return {"success": True, "room_id": room_id, "master_video_url": master_url}
