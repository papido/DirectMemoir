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
        .apt_install("ffmpeg", "curl", "fonts-dejavu-core")
        .pip_install("fastapi[standard]", "requests>=2.31.0", "supabase>=2.3.0", "pydantic>=2.0.0", "boto3>=1.34.0")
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


def upload_file_to_r2(local_file_path: str, storage_key: str, content_type: str = "video/mp4") -> str:
    """Upload new media to R2. Missing credentials or upload failures are fatal."""
    r2_account_id = os.environ.get("R2_ACCOUNT_ID")
    r2_access_key = os.environ.get("R2_ACCESS_KEY_ID")
    r2_secret_key = os.environ.get("R2_SECRET_ACCESS_KEY")
    r2_bucket = os.environ.get("R2_BUCKET_NAME")
    r2_public_url = os.environ.get("R2_PUBLIC_URL")

    clean_key = storage_key.lstrip("/")
    if not all((r2_account_id, r2_access_key, r2_secret_key, r2_bucket, r2_public_url)):
        raise RuntimeError("R2 credentials, bucket, and public URL are required for media uploads")
    from urllib.parse import urlparse
    parsed_url = urlparse(r2_public_url)
    if parsed_url.scheme != "https" or not parsed_url.hostname or parsed_url.hostname.endswith("r2.dev"):
        raise RuntimeError("R2_PUBLIC_URL must be a production HTTPS custom domain")

    import boto3
    from botocore.config import Config
    s3 = boto3.client(
        "s3",
        endpoint_url=f"https://{r2_account_id}.r2.cloudflarestorage.com",
        aws_access_key_id=r2_access_key,
        aws_secret_access_key=r2_secret_key,
        config=Config(signature_version="s3v4"),
        region_name="auto"
    )
    s3.upload_file(
        local_file_path,
        r2_bucket,
        clean_key,
        ExtraArgs={"ContentType": content_type}
    )
    public_url = f"{r2_public_url.rstrip('/')}/{clean_key}"
    print(f"☁️ [R2] Uploaded {clean_key}: {public_url}")
    return public_url


def require_authenticated_user(supabase_url: str, api_key: str, access_token: str) -> str:
    """Verify the caller's Supabase access token before spending render capacity."""
    from supabase import create_client

    expected_url = "https://xglkynabkhbusmgsnnga.supabase.co"
    if supabase_url.rstrip("/") != expected_url or not api_key or not access_token:
        raise ValueError("Authenticated app session required")
    response = create_client(expected_url, api_key).auth.get_user(access_token)
    if not response.user or not response.user.id:
        raise ValueError("Authenticated app session required")
    return str(response.user.id)


def require_internal_stitch_key(provided_key: str) -> None:
    """Only Edge Functions may invoke billable stitch and export work."""
    from hmac import compare_digest

    expected_key = os.environ.get("MODAL_STITCH_SHARED_SECRET") or os.environ.get("R2_SECRET_ACCESS_KEY")
    keys_match = bool(expected_key and provided_key and compare_digest(provided_key, expected_key))
    if not keys_match:
        print(
            "🔴 [stitch_auth] rejected "
            f"expected_key_present={bool(expected_key)} "
            f"provided_key_present={bool(provided_key)} "
            f"keys_match={keys_match}"
        )
        raise ValueError("Internal stitch authorization required")


def slice_audio_segments(
    input_audio_url: str,
    track_id: str,
    supabase_url: str,
    service_role_key: str,
    segment_duration: int = 10
) -> list:
    """
    Downloads original MP3, probes metadata, slices into 10-second MP3 segments,
    uploads them to R2, and inserts rows into public.audio_segments.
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

        # Upload the master audio and slices to R2.
        master_storage_path = f"tracks/{track_id}/master_audio.mp3"
        master_public_url = upload_file_to_r2(input_mp3_path, master_storage_path, "audio/mpeg")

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

            # Upload segment to R2
            seg_storage_path = f"tracks/{track_id}/segments/{seg_filename}"
            seg_public_url = upload_file_to_r2(seg_local_path, seg_storage_path, "audio/mpeg")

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
    service_role_key: str,
    movie_id: str = None,
    is_watermarked: bool = False,
    export_only: bool = False,
    project_type: str = "micro_scene"
) -> str:
    """
    Downloads all 10-second video clips and master MP3, stitches them sequentially,
    optionally burns a DirectMemoir preview watermark into the MP4,
    adds master soundtrack, and uploads the final master .mp4 to R2.
    """
    import requests
    from supabase import create_client, Client

    supabase: Client = create_client(supabase_url, service_role_key)

    with tempfile.TemporaryDirectory() as tmp_dir:
        # 1. Download all 10-second video clips
        local_video_paths = []
        normalized_video_paths = []
        concat_list_file = os.path.join(tmp_dir, "concat_list.txt")

        for idx, url in enumerate(video_clip_urls):
            clip_path = os.path.join(tmp_dir, f"clip_{idx}.mp4")
            for attempt in range(2):
                try:
                    with requests.get(url, stream=True, timeout=(8, 25)) as r:
                        r.raise_for_status()
                        with open(clip_path, "wb") as f:
                            for chunk in r.iter_content(chunk_size=8192):
                                f.write(chunk)
                    break
                except (requests.exceptions.Timeout, requests.exceptions.ConnectionError):
                    if attempt == 1:
                        raise RuntimeError(f"Scene {idx + 1} download timed out") from None
                    print(f"⚠️ Clip {idx + 1} download timed out; retrying once")
                except requests.exceptions.RequestException as exc:
                    status = getattr(exc.response, "status_code", None)
                    detail = f"HTTP {status}" if status else type(exc).__name__
                    raise RuntimeError(f"Scene {idx + 1} download failed ({detail})") from None
            local_video_paths.append(clip_path)

            # Friends Highlights keeps each complete 10-second scene. Micro-Scene
            # uses the shorter editorial windows that make its final cut 23s.
            # - Scene 1 (idx == 0): 0.2s to 8.8s -> 8.6s duration
            # - Scene 2 (idx == 1): 1.8s to 8.0s (-ss 1.8 -to 8.0) -> 6.2s duration
            # - Scene 3 & above (idx >= 2): 1.8s to 10.0s (-ss 1.8 -to 10.0) -> 8.2s duration
            norm_path = os.path.join(tmp_dir, f"norm_{idx}.mp4")
            # The generation request asks MiniMax for 16:9 scenes. Trim and
            # re-encode without scale, crop, pad, or sample-aspect filters so
            # each scene keeps the geometry returned by the video model.
            if project_type == "friends_highlights":
                norm_cmd = [
                    "ffmpeg", "-y",
                    "-i", clip_path,
                    "-c:v", "libx264",
                    "-pix_fmt", "yuv420p",
                    "-c:a", "aac",
                    "-ar", "44100",
                    "-ac", "2",
                    norm_path
                ]
            elif idx == 0:
                norm_cmd = [
                    "ffmpeg", "-y",
                    "-ss", "0.2",
                    "-i", clip_path,
                    "-t", "8.6",
                    "-c:v", "libx264",
                    "-pix_fmt", "yuv420p",
                    "-c:a", "aac",
                    "-ar", "44100",
                    "-ac", "2",
                    norm_path
                ]
            elif idx == 1:
                norm_cmd = [
                    "ffmpeg", "-y",
                    "-ss", "1.8",
                    "-to", "8.0",
                    "-i", clip_path,
                    "-c:v", "libx264",
                    "-pix_fmt", "yuv420p",
                    "-c:a", "aac",
                    "-ar", "44100",
                    "-ac", "2",
                    norm_path
                ]
            else:
                norm_cmd = [
                    "ffmpeg", "-y",
                    "-ss", "1.8",
                    "-to", "10.0",
                    "-i", clip_path,
                    "-c:v", "libx264",
                    "-pix_fmt", "yuv420p",
                    "-c:a", "aac",
                    "-ar", "44100",
                    "-ac", "2",
                    norm_path
                ]
            try:
                subprocess.run(norm_cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                normalized_video_paths.append(norm_path)
            except Exception as norm_err:
                print(f"⚠️ Normalization notice on clip {idx}, using original: {norm_err}")
                normalized_video_paths.append(clip_path)

        with open(concat_list_file, "w") as list_f:
            for p in normalized_video_paths:
                list_f.write(f"file '{p}'\n")

        # 3. Download master audio if provided
        audio_path = None
        if master_audio_url and (master_audio_url.startswith("http://") or master_audio_url.startswith("https://")):
            try:
                audio_candidate = os.path.join(tmp_dir, "master_audio.mp3")
                r_audio = requests.get(master_audio_url, stream=True, timeout=15)
                if r_audio.ok:
                    with open(audio_candidate, "wb") as f:
                        for chunk in r_audio.iter_content(chunk_size=8192):
                            f.write(chunk)
                    audio_path = audio_candidate
            except Exception as a_err:
                print(f"Audio download notice, continuing with video audio: {a_err}")

        # 4. Concatenate scenes (with optional burned-in watermark filter)
        final_mp4_path = os.path.join(tmp_dir, "master_film.mp4")
        
        # Keep the small corner watermark on free stitched exports without
        # changing the scenes' dimensions or sample aspect ratio.
        final_video_filters = []
        if is_watermarked:
            final_video_filters.append(
                "drawtext="
                "fontfile=/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf:"
                "text='Made by DirectMemoir':fontcolor=white:fontsize=22:"
                "box=1:boxcolor=black@0.55:boxborderw=9:"
                "x=w-tw-24:y=h-th-24"
            )
        final_video_filter = ",".join(final_video_filters)

        concat_cmd = [
            "ffmpeg", "-y",
            "-f", "concat",
            "-safe", "0",
            "-i", concat_list_file
        ]
        if audio_path:
            concat_cmd.extend(["-i", audio_path])

        if final_video_filter:
            concat_cmd.extend(["-vf", final_video_filter])

        concat_cmd.extend([
            "-c:v", "libx264",
            "-pix_fmt", "yuv420p",
            "-movflags", "+faststart"
        ])

        if audio_path:
            concat_cmd.extend(["-c:a", "aac", "-b:a", "320k"])
        else:
            concat_cmd.extend(["-c:a", "aac"])

        # Keep the Micro-Scene export at its 23-second video runtime even when
        # the source soundtrack is longer. Friends Highlights length is dynamic.
        if project_type != "friends_highlights":
            concat_cmd.extend(["-t", "23.0"])

        concat_cmd.append(final_mp4_path)
        subprocess.run(concat_cmd, check=True)

        # 4. Upload to Cloudflare R2 in the movie folder.
        actual_movie_id = movie_id or room_id
        timestamp = int(time.time())
        suffix = "_watermarked" if is_watermarked else ""
        master_storage_path = f"rooms/{room_id}/movies/{actual_movie_id}/master_film_{timestamp}{suffix}.mp4"
        master_url = upload_file_to_r2(final_mp4_path, master_storage_path)

        # Update room with master_video_url ONLY if this movie is the primary room movie (movie_id == room_id)
        import uuid
        is_uuid = False
        try:
            uuid.UUID(str(room_id))
            is_uuid = True
        except ValueError:
            is_uuid = False

        if not export_only and is_uuid and (not movie_id or str(movie_id) == str(room_id)):
            try:
                update_payload = {
                    "master_video_url": master_url,
                    "final_video_url": master_url,
                    "status": "completed"
                }
                if is_watermarked:
                    update_payload["master_watermarked_url"] = master_url
                supabase.table("story_rooms").update(update_payload).eq("id", room_id).execute()
            except Exception as update_err:
                print(f"⚠️ Notice: Could not update story_rooms table: {update_err}")

        print(f"🎬 [FFmpeg Stitcher] Master film rendered & uploaded for movie {actual_movie_id}: {master_url}")
        return master_url


def watermark_standalone_video(
    video_url: str,
    room_id: str,
    supabase_url: str,
    service_role_key: str,
    movie_id: str = None
) -> str:
    """
    Downloads a video, burns the DirectMemoir preview watermark into it with FFmpeg,
    and uploads the watermarked version to R2.
    """
    import requests
    from supabase import create_client, Client

    supabase: Client = create_client(supabase_url, service_role_key)

    with tempfile.TemporaryDirectory() as tmp_dir:
        input_path = os.path.join(tmp_dir, "input.mp4")
        output_path = os.path.join(tmp_dir, "watermarked.mp4")

        with requests.get(video_url, stream=True, timeout=60) as r:
            r.raise_for_status()
            with open(input_path, "wb") as f:
                for chunk in r.iter_content(chunk_size=8192):
                    f.write(chunk)

        watermark_vf = (
            "drawtext="
            "fontfile=/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf:"
            "text='Made by DirectMemoir':fontcolor=white:fontsize=22:"
            "box=1:boxcolor=black@0.55:boxborderw=9:"
            "x=w-tw-24:y=h-th-24"
        )

        cmd = [
            "ffmpeg", "-y",
            "-i", input_path,
            "-vf", watermark_vf,
            "-c:v", "libx264",
            "-pix_fmt", "yuv420p",
            "-c:a", "copy",
            output_path
        ]
        subprocess.run(cmd, check=True)

        actual_movie_id = movie_id or room_id
        timestamp = int(time.time())
        storage_key = f"rooms/{room_id}/movies/{actual_movie_id}/watermarked_{timestamp}.mp4"
        watermarked_url = upload_file_to_r2(output_path, storage_key)
        print(f"🎬 [FFmpeg Watermarker] Video watermarked & uploaded: {watermarked_url}")
        return watermarked_url


# Modal Cloud Webhook & Entrypoint
if app is not None:
    r2_secret = modal.Secret.from_name("directmemoir-r2")
    stitch_auth_secret = modal.Secret.from_name("directmemoir-stitch-auth")

    @app.function(cpu=2.0, memory=2048, timeout=600, secrets=[r2_secret])
    def process_song_task(input_audio_url: str, track_id: str, supabase_url: str, service_role_key: str):
        return slice_audio_segments(input_audio_url, track_id, supabase_url, service_role_key)

    @app.function(
        cpu=2.0,
        memory=4096,
        timeout=900,
        secrets=[r2_secret, stitch_auth_secret],
    )
    def stitch_film_task(video_clip_urls: list, master_audio_url: str, room_id: str, supabase_url: str, service_role_key: str, movie_id: str = None, is_watermarked: bool = False, project_type: str = "micro_scene"):
        return stitch_master_film(video_clip_urls, master_audio_url, room_id, supabase_url, service_role_key, movie_id=movie_id, is_watermarked=is_watermarked, project_type=project_type)

    @app.function(cpu=2.0, memory=4096, timeout=900, secrets=[r2_secret, stitch_auth_secret])
    @modal.fastapi_endpoint(method="POST")
    def webhook_stitch_film(data: dict):
        try:
            require_internal_stitch_key(data.get("internal_stitch_key", ""))
            room_id = data.get("room_id")
            movie_id = data.get("movie_id") or room_id
            video_clip_urls = data.get("video_clip_urls", [])
            master_audio_url = data.get("master_audio_url", "")
            supabase_url = data.get("supabase_url") or os.environ.get("SUPABASE_URL", "")
            service_role_key = data.get("service_role_key") or os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
            access_token = data.get("access_token", "")
            export_only = bool(data.get("export_only", False))
            # Every final stitch is a branded preview. Only an explicit export
            # operation may request a clean copy after credit authorization.
            is_watermarked = (
                bool(data.get("is_watermarked", False))
                if export_only
                else True
            )
            preserve_single_scene = bool(data.get("preserve_single_scene", False))
            project_type = data.get("project_type") or "micro_scene"

            if not room_id or not video_clip_urls:
                return {"error": "Missing room_id or video_clip_urls", "success": False}
            require_authenticated_user(supabase_url, service_role_key, access_token)

            if preserve_single_scene and len(video_clip_urls) == 1 and export_only and is_watermarked:
                master_url = watermark_standalone_video(
                    video_url=video_clip_urls[0], room_id=room_id,
                    supabase_url=supabase_url, service_role_key=service_role_key,
                    movie_id=movie_id,
                )
                return {"success": True, "room_id": room_id, "movie_id": movie_id,
                        "master_video_url": master_url, "is_watermarked": True}

            master_url = stitch_master_film(
                video_clip_urls,
                master_audio_url,
                room_id,
                supabase_url,
                service_role_key,
                movie_id=movie_id,
                is_watermarked=is_watermarked,
                export_only=export_only,
                project_type=project_type
            )
            return {"success": True, "room_id": room_id, "movie_id": movie_id, "master_video_url": master_url, "is_watermarked": is_watermarked}
        except Exception as e:
            print(f"🔴 [webhook_stitch_film] Error: {e}")
            return {"success": False, "error": str(e)}

    @app.function(cpu=2.0, memory=2048, timeout=300, secrets=[r2_secret])
    @modal.fastapi_endpoint(method="POST")
    def webhook_watermark_video(data: dict):
        try:
            video_url = data.get("video_url")
            room_id = data.get("room_id")
            movie_id = data.get("movie_id") or room_id
            supabase_url = data.get("supabase_url") or os.environ.get("SUPABASE_URL", "")
            service_role_key = data.get("service_role_key") or os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
            access_token = data.get("access_token", "")
            require_authenticated_user(supabase_url, service_role_key, access_token)

            if not video_url or not room_id:
                return {"error": "Missing video_url or room_id", "success": False}

            watermarked_url = watermark_standalone_video(
                video_url=video_url,
                room_id=room_id,
                supabase_url=supabase_url,
                service_role_key=service_role_key,
                movie_id=movie_id
            )
            return {"success": True, "watermarked_url": watermarked_url}
        except Exception as e:
            print(f"🔴 [webhook_watermark_video] Error: {e}")
            return {"success": False, "error": str(e)}
