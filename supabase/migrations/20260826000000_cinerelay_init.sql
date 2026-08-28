-- ==============================================================================
-- CineRelay Supabase Schema & Security Setup
-- Strictly compatible with Supabase Free Tier ($0)
-- ==============================================================================

-- 1. Profiles & Credit Ledger
create table if not exists public.profiles (
  id uuid references auth.users on delete cascade primary key,
  username text unique,
  avatar_url text,
  credits_balance int default 2 not null check (credits_balance >= 0),
  rc_customer_id text unique,
  created_at timestamptz default now()
);

-- 2. Story Rooms
do $$ begin
  create type room_status as enum ('lobby', 'in_progress', 'generating_media', 'completed');
exception
  when duplicate_object then null;
end $$;

create table if not exists public.story_rooms (
  id uuid default gen_random_uuid() primary key,
  title text not null,
  genre text not null, -- e.g. "80s Synthwave", "Cyberpunk", "Orchestral Fantasy"
  bpm int default 120,
  musical_key text default 'D Minor',
  created_by uuid references public.profiles(id) on delete set null,
  current_turn_user_id uuid references public.profiles(id) on delete set null,
  turn_order uuid[] not null default '{}',
  status room_status default 'lobby',
  final_song_url text,
  final_video_url text,
  created_at timestamptz default now()
);

-- 3. Room Members
create table if not exists public.room_members (
  room_id uuid references public.story_rooms(id) on delete cascade,
  user_id uuid references public.profiles(id) on delete cascade,
  joined_at timestamptz default now(),
  primary key (room_id, user_id)
);

-- 4. Story Turns / Scenes
create table if not exists public.story_turns (
  id uuid default gen_random_uuid() primary key,
  room_id uuid references public.story_rooms(id) on delete cascade,
  user_id uuid references public.profiles(id) on delete set null,
  turn_index int not null,
  scene_text text not null,
  generated_lyrics text,
  clip_video_url text,
  created_at timestamptz default now()
);

-- ==============================================================================
-- Row Level Security (RLS)
-- ==============================================================================

alter table public.profiles enable row level security;
alter table public.story_rooms enable row level security;
alter table public.room_members enable row level security;
alter table public.story_turns enable row level security;

-- Profiles Policies
drop policy if exists "Public profiles are viewable by everyone" on public.profiles;
create policy "Public profiles are viewable by everyone" on public.profiles 
  for select using (true);

drop policy if exists "Users can update own profile" on public.profiles;
create policy "Users can update own profile" on public.profiles 
  for update using (auth.uid() = id);

drop policy if exists "Users can insert own profile" on public.profiles;
create policy "Users can insert own profile" on public.profiles 
  for insert with check (auth.uid() = id);

-- Story Rooms Policies
drop policy if exists "Members can view room" on public.story_rooms;
create policy "Members can view room" on public.story_rooms for select 
  using (
    exists (
      select 1 from public.room_members 
      where room_id = id and user_id = auth.uid()
    ) 
    or created_by = auth.uid()
    or status = 'lobby' -- Allow discovery/joining
  );

drop policy if exists "Users can create rooms" on public.story_rooms;
create policy "Users can create rooms" on public.story_rooms for insert 
  with check (auth.uid() = created_by);

drop policy if exists "Host or members can update room" on public.story_rooms;
create policy "Host or members can update room" on public.story_rooms for update 
  using (
    created_by = auth.uid() 
    or exists (select 1 from public.room_members where room_id = id and user_id = auth.uid())
  );

-- Room Members Policies
drop policy if exists "Members can view other room members" on public.room_members;
create policy "Members can view other room members" on public.room_members for select
  using (true);

drop policy if exists "Users can join rooms" on public.room_members;
create policy "Users can join rooms" on public.room_members for insert
  with check (auth.uid() = user_id);

drop policy if exists "Users can leave rooms" on public.room_members;
create policy "Users can leave rooms" on public.room_members for delete
  using (auth.uid() = user_id);

-- Story Turns Policies
drop policy if exists "Members can view turns" on public.story_turns;
create policy "Members can view turns" on public.story_turns for select 
  using (
    exists (
      select 1 from public.room_members 
      where room_id = story_turns.room_id and user_id = auth.uid()
    )
    or exists (
      select 1 from public.story_rooms
      where id = story_turns.room_id and created_by = auth.uid()
    )
  );

drop policy if exists "Current player can insert turn" on public.story_turns;
create policy "Current player can insert turn" on public.story_turns for insert 
  with check (auth.uid() = user_id);

-- ==============================================================================
-- Storage Bucket Setup (story-media)
-- ==============================================================================

insert into storage.buckets (id, name, public)
values ('story-media', 'story-media', true)
on conflict (id) do nothing;

drop policy if exists "Public media files are accessible by all" on storage.objects;
create policy "Public media files are accessible by all" on storage.objects
  for select using (bucket_id = 'story-media');

drop policy if exists "Authenticated users can upload story media" on storage.objects;
create policy "Authenticated users can upload story media" on storage.objects
  for insert with check (bucket_id = 'story-media' and auth.role() = 'authenticated');

-- ==============================================================================
-- Realtime Subscriptions
-- ==============================================================================

alter publication supabase_realtime add table public.story_rooms;
alter publication supabase_realtime add table public.story_turns;
alter publication supabase_realtime add table public.room_members;

-- ==============================================================================
-- Database Functions & Triggers
-- ==============================================================================

-- 1. Auto-create Profile on Auth Signup (with 2 free credits)
create or replace function public.handle_new_user()
returns trigger as $$
begin
  insert into public.profiles (id, username, avatar_url, credits_balance)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'username', split_part(new.email, '@', 1), 'Director_' || substr(new.id::text, 1, 5)),
    coalesce(new.raw_user_meta_data->>'avatar_url', 'https://api.dicebear.com/7.x/bottts/png?seed=' || new.id::text),
    2 -- Default 2 free credits welcome gift!
  )
  on conflict (id) do nothing;
  return new;
end;
$$ language plpgsql security definer;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- 2. Join Room Helper RPC
create or replace function public.join_room(p_room_id uuid)
returns jsonb as $$
declare
  v_user_id uuid := auth.uid();
  v_room public.story_rooms%rowtype;
begin
  if v_user_id is null then
    raise exception 'Not authenticated';
  end if;

  select * into v_room from public.story_rooms where id = p_room_id;
  if not found then
    raise exception 'Room not found';
  end if;

  -- Add to room members if not already
  insert into public.room_members (room_id, user_id)
  values (p_room_id, v_user_id)
  on conflict (room_id, user_id) do nothing;

  -- Add to turn order if not present and room is still in lobby
  if v_room.status = 'lobby' and not (v_user_id = any(v_room.turn_order)) then
    update public.story_rooms
    set turn_order = array_append(turn_order, v_user_id)
    where id = p_room_id;
  end if;

  return jsonb_build_object('success', true, 'room_id', p_room_id);
end;
$$ language plpgsql security definer;

-- 3. Advance Room Turn Helper RPC
create or replace function public.advance_room_turn(
  p_room_id uuid,
  p_scene_text text
)
returns jsonb as $$
declare
  v_user_id uuid := auth.uid();
  v_room public.story_rooms%rowtype;
  v_turn_count int;
  v_current_idx int;
  v_next_user_id uuid;
  v_total_turns int;
begin
  if v_user_id is null then
    raise exception 'Not authenticated';
  end if;

  select * into v_room from public.story_rooms where id = p_room_id for update;
  if not found then
    raise exception 'Room not found';
  end if;

  if v_room.current_turn_user_id is distinct from v_user_id then
    raise exception 'It is not your turn to write';
  end if;

  -- Count existing turns
  select count(*) into v_turn_count from public.story_turns where room_id = p_room_id;
  v_turn_count := v_turn_count + 1;

  -- Insert the new turn
  insert into public.story_turns (room_id, user_id, turn_index, scene_text)
  values (p_room_id, v_user_id, v_turn_count, p_scene_text);

  v_total_turns := array_length(v_room.turn_order, 1);

  if v_turn_count >= 3 then
    -- Completed all 3 scenes for the 30-second short film!
    update public.story_rooms
    set status = 'generating_media',
        current_turn_user_id = null
    where id = p_room_id;

    return jsonb_build_object(
      'status', 'generating_media',
      'turn_index', v_turn_count,
      'completed', true
    );
  else
    -- Find the next user in turn_order
    v_current_idx := array_position(v_room.turn_order, v_user_id);
    if v_current_idx is null or v_current_idx >= v_total_turns then
      v_next_user_id := v_room.turn_order[1];
    else
      v_next_user_id := v_room.turn_order[v_current_idx + 1];
    end if;

    update public.story_rooms
    set current_turn_user_id = v_next_user_id,
        status = 'in_progress'
    where id = p_room_id;

    return jsonb_build_object(
      'status', 'in_progress',
      'turn_index', v_turn_count,
      'next_user_id', v_next_user_id,
      'completed', false
    );
  end if;
end;
$$ language plpgsql security definer;

-- 4. Deduct 1 Credit for Video Generation
create or replace function public.deduct_film_credit(p_user_id uuid)
returns boolean as $$
declare
  v_balance int;
begin
  select credits_balance into v_balance from public.profiles where id = p_user_id for update;
  if v_balance is null or v_balance < 1 then
    return false;
  end if;

  update public.profiles
  set credits_balance = credits_balance - 1
  where id = p_user_id;

  return true;
end;
$$ language plpgsql security definer;

-- 5. RevenueCat Credit Grant RPC (Called by Edge Function Webhook)
create or replace function public.grant_purchased_credits(
  p_rc_customer_id text,
  p_credits int
)
returns int as $$
declare
  v_new_balance int;
begin
  update public.profiles
  set credits_balance = credits_balance + p_credits
  where rc_customer_id = p_rc_customer_id or id::text = p_rc_customer_id
  returning credits_balance into v_new_balance;

  return coalesce(v_new_balance, -1);
end;
$$ language plpgsql security definer;
