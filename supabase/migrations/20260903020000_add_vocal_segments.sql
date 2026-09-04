-- ==============================================================================
-- Migration: Add Vocal Segments for Lip-Sync Video Generation & Full Song Preservation
-- ==============================================================================

alter table public.audio_segments
  add column if not exists vocal_segment_url text,
  add column if not exists instrumental_segment_url text;
