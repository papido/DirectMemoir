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
-- Ensure public/service access for storage paths under story-media
create policy "Public reference and frame images are viewable by all"
on storage.objects for select
using (bucket_id = 'story-media');

create policy "Users can upload reference images and frames"
on storage.objects for insert
with check (bucket_id = 'story-media');
