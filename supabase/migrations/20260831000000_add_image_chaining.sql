-- ==============================================================================
-- Migration: Add Reference Image Uploads & Last-Frame Continuity Chaining
-- ==============================================================================

-- 1. Add reference_images array column to story_rooms
alter table public.story_rooms
add column if not exists reference_images text[] default '{}';

-- 2. Add reference_image_urls and last_frame_url to story_turns
alter table public.story_turns
add column if not exists reference_image_urls text[] default '{}',
add column if not exists last_frame_url text;

-- 3. Storage bucket policies for reference images and frames
-- Ensure story-media bucket exists and is public
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('story-media', 'story-media', true, 104857600, null)
on conflict (id) do update set public = true;

-- Ensure public/service access for storage paths under story-media
drop policy if exists "Public reference and frame images are viewable by all" on storage.objects;
create policy "Public reference and frame images are viewable by all"
on storage.objects for select
using (bucket_id = 'story-media');

drop policy if exists "Users can upload reference images and frames" on storage.objects;
create policy "Users can upload reference images and frames"
on storage.objects for insert
with check (bucket_id = 'story-media');

