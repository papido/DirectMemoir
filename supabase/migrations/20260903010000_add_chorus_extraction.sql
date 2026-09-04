-- ==============================================================================
-- Migration: Add Chorus Extraction Columns for 30-Second Music Video Generation
-- ==============================================================================

alter table public.tracks
  add column if not exists chorus_audio_path text,
  add column if not exists chorus_start_time numeric default 10.0,
  add column if not exists chorus_end_time numeric default 20.0;

alter table public.audio_segments
  add column if not exists is_chorus boolean default false,
  add column if not exists segment_type text default 'verse';
