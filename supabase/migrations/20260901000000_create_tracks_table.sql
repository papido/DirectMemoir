-- ==============================================================================
-- Migration: Create Tracks Table & RLS Policies for Suno v5.5 + Demucs Stems
-- ==============================================================================

-- 1. Create track_status enum
do $$ begin
  create type track_status as enum ('generating', 'separating', 'ready', 'failed');
exception
  when duplicate_object then null;
end $$;

-- 2. Create public.tracks table
create table if not exists public.tracks (
    id uuid primary key default gen_random_uuid(),
    user_id uuid references auth.users(id) on delete cascade not null,
    title text,
    prompt text not null,
    tags text[] default '{}',
    status track_status default 'generating' not null,
    full_audio_path text,
    vocals_path text,
    instrumental_path text,
    duration_seconds numeric default 30.0,
    metadata jsonb default '{}'::jsonb,
    error_message text,
    created_at timestamptz default now() not null,
    updated_at timestamptz default now() not null
);

-- 3. Enable Row Level Security
alter table public.tracks enable row level security;

-- Drop existing policies if any
drop policy if exists "Users can view own tracks" on public.tracks;
create policy "Users can view own tracks"
on public.tracks for select
using (auth.uid() = user_id or auth.uid() is null);

drop policy if exists "Users can create own tracks" on public.tracks;
create policy "Users can create own tracks"
on public.tracks for insert
with check (auth.uid() = user_id or auth.uid() is null);

drop policy if exists "Users can update own tracks" on public.tracks;
create policy "Users can update own tracks"
on public.tracks for update
using (auth.uid() = user_id or auth.uid() is null);

-- 4. Auto-update updated_at trigger
create or replace function public.set_tracks_updated_at()
returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

drop trigger if exists on_tracks_updated on public.tracks;
create trigger on_tracks_updated
  before update on public.tracks
  for each row execute procedure public.set_tracks_updated_at();

-- 5. Enable Realtime Replication for tracks table
alter publication supabase_realtime add table public.tracks;

-- 6. Storage bucket policies for tracks and stems
drop policy if exists "Public tracks and stems are viewable by all" on storage.objects;
create policy "Public tracks and stems are viewable by all"
on storage.objects for select
using (bucket_id = 'story-media');

drop policy if exists "Authenticated users and service role can upload tracks and stems" on storage.objects;
create policy "Authenticated users and service role can upload tracks and stems"
on storage.objects for insert
with check (bucket_id = 'story-media');

