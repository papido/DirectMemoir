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
import re
import tempfile
import subprocess
import textwrap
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
    project_type: str = "micro_scene",
    intro_image_url: str = None,
    outro_image_url: str = None,
    title_text: str = "",
    epilogue_text: str = "",
    genre: str = "Cinematic",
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
            # uses shorter editorial windows; a fourth scene extends its base cut.
            # - Scene 1 (idx == 0): 0.2s to 8.8s -> 8.6s duration
            # - Scene 2 (idx == 1): 1.8s to 8.0s (-ss 1.8 -to 8.0) -> 6.2s duration
            # - Scene 3 & above (idx >= 2): 1.8s to 10.0s (-ss 1.8 -to 10.0) -> 8.2s duration
            norm_path = os.path.join(tmp_dir, f"norm_{idx}.mp4")
            # Normalize every clip to the card geometry so concat keeps all
            # all scene/card segments aligned even if MiniMax returns a rotated video.
            geometry_filter = (
                "scale=854:480:force_original_aspect_ratio=decrease,"
                "pad=854:480:(ow-iw)/2:(oh-ih)/2,"
                "setsar=1,setdar=16/9,fps=25"
            )
            if project_type == "friends_highlights":
                norm_cmd = [
                    "ffmpeg", "-y",
                    "-i", clip_path,
                    "-vf", geometry_filter,
                    "-metadata:s:v:0", "rotate=0",
                    "-c:v", "libx264",
                    "-pix_fmt", "yuv420p",
                    "-c:a", "aac",
                    "-ar", "44100",
                    "-ac", "2",
                    norm_path
                ]
            elif project_type == "friend_scene":
                norm_cmd = [
                    "ffmpeg", "-y", "-i", clip_path, "-t", "5",
                    "-vf", geometry_filter, "-metadata:s:v:0", "rotate=0",
                    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac",
                    "-ar", "44100", "-ac", "2", norm_path,
                ]
            elif idx == 0:
                norm_cmd = [
                    "ffmpeg", "-y",
                    "-ss", "0.2",
                    "-i", clip_path,
                    "-t", "8.6",
                    "-vf", geometry_filter,
                    "-metadata:s:v:0", "rotate=0",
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
                    "-vf", geometry_filter,
                    "-metadata:s:v:0", "rotate=0",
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
                    "-vf", geometry_filter,
                    "-metadata:s:v:0", "rotate=0",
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

        # Still cards are rendered as two-second video clips with exact text
        # overlaid by FFmpeg, so image model typography cannot change the title.
        def render_story_card(image_url: str, label: str, text: str) -> str:
            if not image_url or not text:
                raise RuntimeError(f"Missing {label} image or text")
            image_path = os.path.join(tmp_dir, f"{label}.png")
            with requests.get(image_url, stream=True, timeout=(8, 30)) as response:
                response.raise_for_status()
                with open(image_path, "wb") as image_file:
                    for chunk in response.iter_content(chunk_size=8192):
                        image_file.write(chunk)
            text_path = os.path.join(tmp_dir, f"{label}.txt")
            with open(text_path, "w", encoding="utf-8") as text_file:
                text_file.write(textwrap.fill(text.strip(), width=32))
            card_path = os.path.join(tmp_dir, f"{label}.mp4")
            y = "60" if label == "intro" else "(h-text_h)/2"
            font_size = "25" if label == "intro" else "27"
            normalized_genre = (genre or "").lower()
            if re.search(r"sci.?fi|science fiction|cyberpunk|synthwave|space opera", normalized_genre):
                font_file = "/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf"
                font_color = "0xA5F3FC"
            elif re.search(r"horror|thriller|mystery|noir|crime", normalized_genre):
                font_file = "/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf"
                font_color = "0xF5E6D3"
            elif re.search(r"romance|romantic|drama|historical|period|fantasy|adventure|epic", normalized_genre):
                font_file = "/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf"
                font_color = "0xFFE4C7" if re.search(r"romance|romantic|drama|historical|period", normalized_genre) else "0xF6D48B"
            elif re.search(r"comedy|family|musical|music", normalized_genre):
                font_file = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
                font_color = "0xFFF4D6"
            else:
                font_file = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
                font_color = "white"
            text_box = ""
            text_filter = (
                "scale=854:480:force_original_aspect_ratio=increase,"
                "crop=854:480,setsar=1,fps=25,"
                f"drawtext=fontfile={font_file}:"
                f"textfile={text_path}:expansion=none:fontcolor={font_color}:fontsize={font_size}:"
                f"{text_box}shadowcolor=black@0.8:shadowx=2:shadowy=2:"
                f"x=(w-text_w)/2:y={y}"
            )
            subprocess.run([
                "ffmpeg", "-y", "-loop", "1", "-framerate", "25", "-i", image_path,
                "-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=44100",
                "-t", "2", "-vf", text_filter, "-c:v", "libx264", "-pix_fmt", "yuv420p",
                "-c:a", "aac", "-shortest", card_path,
            ], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            return card_path

        if project_type in ("micro_scene", "friend_scene") and intro_image_url and outro_image_url:
            normalized_video_paths.insert(0, render_story_card(intro_image_url, "intro", title_text))
            normalized_video_paths.append(render_story_card(outro_image_url, "outro", epilogue_text))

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
                "text='Made by DirectMemoir':fontcolor=white:fontsize=15:"
                "box=1:boxcolor=black@0.55:boxborderw=6:"
                "x=w-tw-16:y=h-th-16"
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

        # Scene 1 + Scene 2 total 14.8 seconds; each later scene adds 8.2s.
        # Intro and epilogue cards add two seconds each.
        if project_type != "friends_highlights":
            scene_duration = 14.8 + max(0, len(video_clip_urls) - 2) * 8.2
            if project_type == "friend_scene":
                scene_duration = len(video_clip_urls) * 5.0
            card_duration = 4.0 if intro_image_url and outro_image_url else 0.0
            concat_cmd.extend(["-t", f"{scene_duration + card_duration:.1f}"])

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
    def stitch_film_task(video_clip_urls: list, master_audio_url: str, room_id: str, supabase_url: str, service_role_key: str, movie_id: str = None, is_watermarked: bool = False, project_type: str = "micro_scene", intro_image_url: str = None, outro_image_url: str = None, title_text: str = "", epilogue_text: str = "", genre: str = "Cinematic"):
        return stitch_master_film(video_clip_urls, master_audio_url, room_id, supabase_url, service_role_key, movie_id=movie_id, is_watermarked=is_watermarked, project_type=project_type, intro_image_url=intro_image_url, outro_image_url=outro_image_url, title_text=title_text, epilogue_text=epilogue_text, genre=genre)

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
            intro_image_url = data.get("intro_image_url")
            outro_image_url = data.get("outro_image_url")
            title_text = data.get("title_text", "")
            epilogue_text = data.get("epilogue_text", "")
            genre = data.get("genre", "Cinematic")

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
                project_type=project_type,
                intro_image_url=intro_image_url,
                outro_image_url=outro_image_url,
                title_text=title_text,
                epilogue_text=epilogue_text,
                genre=genre,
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
