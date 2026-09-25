-- Scene clip URLs are stored by scene index. The delete and stitch functions
-- read this array, and older rooms start with an empty list.
ALTER TABLE public.story_rooms
  ADD COLUMN IF NOT EXISTS block_video_urls text[] NOT NULL DEFAULT '{}'::text[];
