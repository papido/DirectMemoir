-- ==============================================================================
-- Migration: Complete Music Video Pipeline, Audio Segments & Character Continuity
-- ==============================================================================

-- 1. Update track_status enum to include 'selection_pending' if not already present
do $$ begin
  alter type track_status add value if not exists 'selection_pending' before 'ready';
exception
  when others then null;
end $$;

-- 2. Enhance public.tracks table
alter table public.tracks
  add column if not exists task_id text,
  add column if not exists vocalist_type text default 'duet',
  add column if not exists duration_mode text default '30s',
  add column if not exists candidate_tracks jsonb default '[]'::jsonb,
  add column if not exists selected_track_index int default 0,
  add column if not exists audio_metadata jsonb default '{}'::jsonb;

-- 3. Create public.audio_segments table for 10-second segmented clips
create table if not exists public.audio_segments (
  id uuid primary key default gen_random_uuid(),
  track_id text not null,
  room_id uuid references public.story_rooms(id) on delete cascade,
  segment_number int not null,
  start_time numeric not null,
  end_time numeric not null,
  audio_segment_url text not null,
  status text default 'ready' not null,
  created_at timestamptz default now() not null
);

-- Enable RLS on audio_segments
alter table public.audio_segments enable row level security;

drop policy if exists "Audio segments are viewable by all" on public.audio_segments;
create policy "Audio segments are viewable by all"
on public.audio_segments for select
using (true);

drop policy if exists "Audio segments can be inserted by authenticated or service" on public.audio_segments;
create policy "Audio segments can be inserted by authenticated or service"
on public.audio_segments for insert
with check (true);

-- Enable Realtime for audio_segments
alter publication supabase_realtime add table public.audio_segments;

-- 4. Add character continuity columns to public.story_rooms
alter table public.story_rooms
  add column if not exists character_a_url text,
  add column if not exists character_b_url text,
  add column if not exists master_video_url text,
  add column if not exists duration_mode text default '30s';
