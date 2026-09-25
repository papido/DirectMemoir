"""Remove test videos from app-controlled storage before launch.

Dry run by default. Requires boto3 and supabase-py:
    python3 -m pip install boto3 supabase

Set SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, R2_ACCOUNT_ID,
R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, and R2_BUCKET_NAME.
Only MP4 files below rooms/ are removed. The bundled defaults/sample_scene.mp4,
photos, audio, users, credits, and room membership are left alone.
"""

import argparse
import os
from urllib.parse import urlsplit


BUCKET = "story-media"
ROOM_VIDEO_FIELDS = (
    "final_video_url",
    "master_video_url",
    "master_watermarked_url",
    "block_video_urls",
    "final_stitch_at",
)
TURN_VIDEO_FIELDS = (
    "clip_video_url",
    "shot_1_video_url",
    "shot_2_video_url",
    "watermarked_clip_url",
)


def required_env(name):
    value = os.environ.get(name)
    if not value:
        raise RuntimeError(f"Missing {name}")
    return value


def database_rows(client, table, fields):
    offset = 0
    while True:
        page = (
            client.table(table)
            .select("id," + ",".join(fields))
            .order("id")
            .range(offset, offset + 499)
            .execute()
            .data
        )
        yield from page
        if len(page) < 500:
            return
        offset += len(page)


def r2_videos(s3, bucket):
    objects = []
    paginator = s3.get_paginator("list_objects_v2")
    for page in paginator.paginate(Bucket=bucket, Prefix="rooms/"):
        for item in page.get("Contents", []):
            key = item["Key"]
            if key.lower().endswith(".mp4"):
                objects.append((key, item.get("Size", 0)))
    return objects


def supabase_videos(client, prefix="rooms"):
    paths = []
    offset = 0
    storage = client.storage.from_(BUCKET)
    while True:
        page = storage.list(prefix, {"limit": 1000, "offset": offset})
        for item in page:
            name = item.get("name")
            if not name or name in (".", ".emptyFolderPlaceholder"):
                continue
            path = f"{prefix}/{name}"
            if item.get("id") is None and item.get("metadata") is None:
                paths.extend(supabase_videos(client, path))
            elif path.lower().endswith(".mp4"):
                paths.append(path)
        if len(page) < 1000:
            return paths
        offset += len(page)


def collect_plan(client, s3, bucket):
    rooms = [
        row for row in database_rows(client, "story_rooms", ROOM_VIDEO_FIELDS)
        if any(row.get(field) for field in ROOM_VIDEO_FIELDS)
    ]
    turns = [
        row for row in database_rows(client, "story_turns", TURN_VIDEO_FIELDS)
        if any(row.get(field) for field in TURN_VIDEO_FIELDS)
    ]
    return {
        "r2": r2_videos(s3, bucket),
        "supabase": supabase_videos(client),
        "rooms": rooms,
        "turns": turns,
    }


def print_plan(plan):
    r2_bytes = sum(size for _, size in plan["r2"])
    print(f"R2 room videos: {len(plan['r2'])} ({r2_bytes:,} bytes)")
    print(f"Supabase Storage room videos: {len(plan['supabase'])}")
    print(f"Room records with video links: {len(plan['rooms'])}")
    print(f"Scene records with video links: {len(plan['turns'])}")
    for key, _ in plan["r2"][:5]:
        print(f"  R2: {key}")
    for key in plan["supabase"][:5]:
        print(f"  Supabase: {key}")


def chunks(items, size):
    for offset in range(0, len(items), size):
        yield items[offset:offset + size]


def execute_plan(client, s3, bucket, plan):
    for batch in chunks([key for key, _ in plan["r2"]], 500):
        result = s3.delete_objects(
            Bucket=bucket,
            Delete={"Objects": [{"Key": key} for key in batch], "Quiet": True},
        )
        if result.get("Errors"):
            raise RuntimeError(f"R2 deletion failed: {result['Errors'][:3]}")

    storage = client.storage.from_(BUCKET)
    for batch in chunks(plan["supabase"], 100):
        storage.remove(batch)

    for row in plan["turns"]:
        client.table("story_turns").update({
            "clip_video_url": None,
            "shot_1_video_url": None,
            "shot_2_video_url": None,
            "watermarked_clip_url": None,
        }).eq("id", row["id"]).execute()

    for row in plan["rooms"]:
        client.table("story_rooms").update({
            "final_video_url": None,
            "master_video_url": None,
            "master_watermarked_url": None,
            "block_video_urls": [],
            "final_stitch_at": None,
            "last_scene_rendered_at": None,
            "video_expires_at": None,
            "video_expired": False,
            "status": "lobby",
        }).eq("id", row["id"]).execute()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--execute", action="store_true", help="Perform the purge after final testing")
    parser.add_argument(
        "--confirm-project-ref",
        help="Required with --execute; must equal the Supabase project in SUPABASE_URL",
    )
    parser.add_argument(
        "--confirm-r2-bucket",
        help="Required with --execute; must equal R2_BUCKET_NAME",
    )
    args = parser.parse_args()

    supabase_url = required_env("SUPABASE_URL").rstrip("/")
    project_ref = (urlsplit(supabase_url).hostname or "").split(".")[0]
    bucket = required_env("R2_BUCKET_NAME")
    if args.execute and args.confirm_project_ref != project_ref:
        parser.error(f"--execute requires --confirm-project-ref {project_ref}")
    if args.execute and args.confirm_r2_bucket != bucket:
        parser.error(f"--execute requires --confirm-r2-bucket {bucket}")

    try:
        import boto3
        from botocore.config import Config
        from supabase import create_client
    except ImportError as error:
        raise RuntimeError("Install dependencies: python3 -m pip install boto3 supabase") from error

    client = create_client(supabase_url, required_env("SUPABASE_SERVICE_ROLE_KEY"))
    s3 = boto3.client(
        "s3",
        endpoint_url=f"https://{required_env('R2_ACCOUNT_ID')}.r2.cloudflarestorage.com",
        aws_access_key_id=required_env("R2_ACCESS_KEY_ID"),
        aws_secret_access_key=required_env("R2_SECRET_ACCESS_KEY"),
        region_name="auto",
        config=Config(signature_version="s3v4"),
    )
    plan = collect_plan(client, s3, bucket)
    print(f"Supabase project: {project_ref}; R2 bucket: {bucket}")
    print_plan(plan)
    if not args.execute:
        print("Dry run only. No files or records were changed.")
        return

    execute_plan(client, s3, bucket, plan)
    remaining = collect_plan(client, s3, bucket)
    if any(remaining.values()):
        print("Some video files or links remain; rerun the purge after checking the error.")
        print_plan(remaining)
        raise RuntimeError("Prelaunch video purge is incomplete")
    print("Purge complete: no room MP4 files or database video links remain.")


if __name__ == "__main__":
    main()
