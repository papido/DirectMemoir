-- ==============================================================================
-- Migration: Add 30-Day Video Storage Lifecycle & Auto-Cleanup
-- ==============================================================================

-- 1. Add video_expires_at column to story_rooms to track expiration time
alter table public.story_rooms
  add column if not exists video_expires_at timestamptz default (now() + interval '30 days'),
  add column if not exists video_expired boolean default false;

-- Populate existing completed rooms with expiration timestamp if null
update public.story_rooms
set video_expires_at = coalesce(created_at, now()) + interval '30 days'
where video_expires_at is null;

-- 2. Create cleanup function to purge expired video files from storage.objects
-- and mark story_rooms.video_expired = true
create or replace function public.cleanup_expired_videos()
returns table (
  purged_room_id uuid,
  purged_storage_path text
)
language plpgsql
security definer
set search_path = public, storage
as $$
declare
  r record;
  storage_record record;
begin
  -- Find all rooms where the 30-day lifecycle has lapsed and videos haven't been marked expired
  for r in
    select id, title
    from public.story_rooms
    where video_expires_at < now()
      and video_expired = false
  loop
    -- Look for room video assets in story-media bucket under rooms/{room_id}/
    for storage_record in
      select name
      from storage.objects
      where bucket_id = 'story-media'
        and name like 'rooms/' || r.id || '/%'
    loop
      -- Delete the expired storage object
      delete from storage.objects
      where bucket_id = 'story-media'
        and name = storage_record.name;

      purged_room_id := r.id;
      purged_storage_path := storage_record.name;
      return next;
    end loop;

    -- Update room record to mark video expired
    update public.story_rooms
    set 
      video_expired = true,
      final_video_url = null,
      master_video_url = null
    where id = r.id;

  end loop;
end;
$$;

-- Grant execution to service_role and postgres
grant execute on function public.cleanup_expired_videos() to service_role;
grant execute on function public.cleanup_expired_videos() to postgres;

-- 3. Schedule daily automated cron execution via pg_cron (if extension is available)
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    -- Run daily at 03:00 UTC
    perform cron.unschedule('cleanup-30-day-expired-videos');
    perform cron.schedule(
      'cleanup-30-day-expired-videos',
      '0 3 * * *',
      'select public.cleanup_expired_videos();'
    );
  end if;
exception
  when others then
    raise notice 'pg_cron extension not active or permission denied; cleanup can be triggered via edge function';
end $$;
