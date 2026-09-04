-- ==============================================================================
-- Migration: Add Character A & B Text Descriptions to Story Rooms
-- ==============================================================================

alter table public.story_rooms
  add column if not exists character_a_desc text,
  add column if not exists character_b_desc text;
