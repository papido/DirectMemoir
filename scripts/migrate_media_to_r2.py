"""Copy legacy story-media objects to R2, then rewrite database URLs.

Requires: pip install boto3 requests supabase
Run --copy first, then --rewrite. Originals remain in Supabase Storage.
"""

import argparse
import mimetypes
import os
import tempfile
from urllib.parse import quote, unquote, urlsplit

import boto3
import requests
from botocore.config import Config
from botocore.exceptions import ClientError
from supabase import create_client


FIELDS = {
    "story_rooms": (
        "final_song_url", "final_video_url", "master_video_url", "master_watermarked_url",
        "character_a_url", "character_b_url", "last_frame_url", "reference_images", "block_video_urls",
    ),
    "story_turns": (
        "clip_video_url", "shot_1_video_url", "shot_2_video_url", "shot_1_audio_url",
        "shot_2_audio_url", "last_frame_url", "reference_image_urls", "watermarked_clip_url",
    ),
    "tracks": (
        "full_audio_path", "vocals_path", "instrumental_path", "chorus_audio_path",
        "candidate_tracks",
    ),
    "audio_segments": ("audio_segment_url", "vocal_segment_url", "instrumental_segment_url"),
}


def required(name):
    value = os.environ.get(name)
    if not value:
        raise RuntimeError(f"Missing {name}")
    return value


def object_exists(s3, bucket, key):
    try:
        return s3.head_object(Bucket=bucket, Key=key)
    except ClientError as error:
        if error.response.get("Error", {}).get("Code") in ("404", "NoSuchKey", "NotFound"):
            return None
        raise


def storage_keys(supabase, prefix=""):
    offset = 0
    while True:
        page = supabase.storage.from_("story-media").list(prefix, {
            "limit": 1000, "offset": offset,
            "sortBy": {"column": "name", "order": "asc"},
        })
        for item in page:
            name = item["name"]
            if name in (".emptyFolderPlaceholder", "."):
                continue
            path = f"{prefix}/{name}" if prefix else name
            if item.get("id") is None and item.get("metadata") is None:
                yield from storage_keys(supabase, path)
            else:
                yield path, (item.get("metadata") or {}).get("size")
        if len(page) < 1000:
            break
        offset += len(page)


def migrate():
    parser = argparse.ArgumentParser(description=__doc__)
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--copy", action="store_true", help="Copy missing Supabase objects to R2")
    action.add_argument("--rewrite", action="store_true", help="Rewrite database URLs after copying")
    args = parser.parse_args()

    supabase_url = required("SUPABASE_URL").rstrip("/")
    supabase_key = required("SUPABASE_SERVICE_ROLE_KEY")
    account_id = required("R2_ACCOUNT_ID")
    bucket = required("R2_BUCKET_NAME")
    public_base = required("R2_PUBLIC_URL").rstrip("/")
    if urlsplit(public_base).scheme != "https" or urlsplit(public_base).hostname.endswith("r2.dev"):
        raise RuntimeError("R2_PUBLIC_URL must be the production custom domain")
    access_id = required("R2_ACCESS_KEY_ID")
    secret_key = required("R2_SECRET_ACCESS_KEY")
    legacy_r2 = os.environ.get("R2_LEGACY_PUBLIC_URL", "").rstrip("/")
    old_bases = [f"{supabase_url}/storage/v1/object/public/story-media"]
    if legacy_r2:
        old_bases.append(legacy_r2)

    supabase = create_client(supabase_url, supabase_key)
    s3 = boto3.client(
        "s3", endpoint_url=f"https://{account_id}.r2.cloudflarestorage.com",
        aws_access_key_id=access_id, aws_secret_access_key=secret_key,
        region_name="auto", config=Config(signature_version="s3v4"),
    )

    if args.copy:
        copied = skipped = 0
        for key, source_size in storage_keys(supabase):
            existing = object_exists(s3, bucket, key)
            if existing:
                if source_size is not None and existing["ContentLength"] != int(source_size):
                    raise RuntimeError(f"Conflicting R2 object size for {key}; inspect before rewriting URLs")
                skipped += 1
                continue
            source = f"{supabase_url}/storage/v1/object/public/story-media/{quote(key, safe='/')}"
            with requests.get(source, headers={"Authorization": f"Bearer {supabase_key}"},
                              stream=True, timeout=(10, 120)) as response:
                response.raise_for_status()
                with tempfile.NamedTemporaryFile() as temp:
                    for chunk in response.iter_content(1024 * 1024):
                        temp.write(chunk)
                    temp.flush()
                    content_type = mimetypes.guess_type(key)[0] or response.headers.get("Content-Type") or "application/octet-stream"
                    s3.upload_file(temp.name, bucket, key, ExtraArgs={"ContentType": content_type})
                    if object_exists(s3, bucket, key)["ContentLength"] != temp.tell():
                        raise RuntimeError(f"R2 size mismatch for {key}")
            copied += 1
            print(f"Copied {key}")
        print(f"Copied {copied}; already in R2: {skipped}")
        return

    def rewrite(value):
        if isinstance(value, str):
            for base in old_bases:
                if value.startswith(base + "/"):
                    suffix = value[len(base) + 1:]
                    key = unquote(suffix.split("?", 1)[0])
                    if not object_exists(s3, bucket, key):
                        raise RuntimeError(f"Missing R2 object for stored URL: {key}")
                    return f"{public_base}/{suffix}"
            return value
        if isinstance(value, list):
            return [rewrite(item) for item in value]
        if isinstance(value, dict):
            return {key: rewrite(item) for key, item in value.items()}
        return value

    changed = 0
    for table, fields in FIELDS.items():
        offset = 0
        while True:
            rows = supabase.table(table).select("id," + ",".join(fields)).order("id").range(offset, offset + 99).execute().data
            for row in rows:
                updates = {}
                for field in fields:
                    if field in row:
                        replacement = rewrite(row[field])
                        if replacement != row[field]:
                            updates[field] = replacement
                if updates:
                    supabase.table(table).update(updates).eq("id", row["id"]).execute()
                    changed += 1
                    print(f"Updated {table}/{row['id']}: {', '.join(updates)}")
            if len(rows) < 100:
                break
            offset += len(rows)
    print(f"Updated {changed} database rows. Verify playback before removing legacy access.")


if __name__ == "__main__":
    migrate()
