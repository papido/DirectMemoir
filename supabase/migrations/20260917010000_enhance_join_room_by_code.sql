-- ==============================================================================
-- Enhance Room Joining & Creation: 
-- Support 8-Character Prefix or Full UUID, Legacy Codes, Auto-Profile & create_room_v2
-- ==============================================================================

-- 1. Drop foreign key to auth.users on profiles so guest directors can create profiles and rooms
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_id_fkey;

-- 2. Ensure legacy_code column exists on story_rooms for backward-compatibility
ALTER TABLE public.story_rooms ADD COLUMN IF NOT EXISTS legacy_code text;
CREATE INDEX IF NOT EXISTS idx_story_rooms_legacy_code ON public.story_rooms(legacy_code);

-- 2. Helper function to find a story room by full UUID, prefix code, or legacy code
CREATE OR REPLACE FUNCTION public.find_room_by_code(p_code text)
RETURNS SETOF public.story_rooms AS $$
BEGIN
  RETURN QUERY
  SELECT * FROM public.story_rooms
  WHERE id::text ILIKE (lower(trim(p_code)) || '%')
     OR (legacy_code IS NOT NULL AND (lower(legacy_code) = lower(trim(p_code)) OR lower(legacy_code) ILIKE (lower(trim(p_code)) || '%')))
  ORDER BY created_at DESC
  LIMIT 1;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 3. Enhanced create_room_v2: Allows authenticated & guest users to create rooms without RLS blocks
CREATE OR REPLACE FUNCTION public.create_room_v2(
  p_title text,
  p_genre text,
  p_bpm int DEFAULT 120,
  p_musical_key text DEFAULT 'D Minor',
  p_user_id uuid DEFAULT null,
  p_project_type text DEFAULT 'micro_scene',
  p_duration_mode text DEFAULT '30s',
  p_reference_images text[] DEFAULT '{}',
  p_character_a_desc text DEFAULT null,
  p_character_b_desc text DEFAULT null,
  p_username text DEFAULT null,
  p_avatar_url text DEFAULT null,
  p_legacy_code text DEFAULT null
)
RETURNS jsonb AS $$
DECLARE
  v_effective_user_id uuid := coalesce(auth.uid(), p_user_id);
  v_room public.story_rooms%rowtype;
  v_char_a text := null;
  v_char_b text := null;
BEGIN
  IF v_effective_user_id IS NULL THEN
    RAISE EXCEPTION 'User ID is required to create a room';
  END IF;

  -- Ensure profile exists in public.profiles (to satisfy foreign key)
  INSERT INTO public.profiles (id, username, avatar_url)
  VALUES (
    v_effective_user_id,
    coalesce(p_username, 'Director_' || substring(v_effective_user_id::text from 1 for 6)),
    coalesce(p_avatar_url, 'https://api.dicebear.com/7.x/bottts/png?seed=' || v_effective_user_id::text)
  )
  ON CONFLICT (id) DO UPDATE SET
    username = coalesce(excluded.username, public.profiles.username),
    avatar_url = coalesce(excluded.avatar_url, public.profiles.avatar_url);

  -- Extract character images if provided in reference array
  IF array_length(p_reference_images, 1) >= 1 THEN
    v_char_a := p_reference_images[1];
  END IF;
  IF array_length(p_reference_images, 1) >= 2 THEN
    v_char_b := p_reference_images[2];
  END IF;

  -- Insert new story room
  INSERT INTO public.story_rooms (
    title,
    genre,
    bpm,
    musical_key,
    created_by,
    current_turn_user_id,
    turn_order,
    status,
    reference_images,
    character_a_url,
    character_b_url,
    character_a_desc,
    character_b_desc,
    project_type,
    duration_mode,
    legacy_code
  )
  VALUES (
    p_title,
    p_genre,
    coalesce(p_bpm, 120),
    coalesce(p_musical_key, 'D Minor'),
    v_effective_user_id,
    v_effective_user_id,
    ARRAY[v_effective_user_id],
    'lobby',
    coalesce(p_reference_images, '{}'),
    v_char_a,
    v_char_b,
    p_character_a_desc,
    p_character_b_desc,
    coalesce(p_project_type, 'micro_scene'),
    coalesce(p_duration_mode, '30s'),
    lower(trim(p_legacy_code))
  )
  RETURNING * INTO v_room;

  -- Add creator to room_members
  INSERT INTO public.room_members (room_id, user_id)
  VALUES (v_room.id, v_effective_user_id)
  ON CONFLICT (room_id, user_id) DO NOTHING;

  RETURN jsonb_build_object(
    'success', true,
    'room_id', v_room.id,
    'room', row_to_json(v_room)
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 4. Enhanced join_room_v2: Resolves room, ensures profile, adds to members & turn order
CREATE OR REPLACE FUNCTION public.join_room_v2(
  p_code text,
  p_user_id uuid,
  p_username text DEFAULT null,
  p_avatar_url text DEFAULT null
)
RETURNS jsonb AS $$
DECLARE
  v_room public.story_rooms%rowtype;
  v_effective_user_id uuid := coalesce(auth.uid(), p_user_id);
BEGIN
  IF v_effective_user_id IS NULL THEN
    RAISE EXCEPTION 'User ID is required';
  END IF;

  -- Find room by full UUID, prefix code, or legacy code
  SELECT * INTO v_room FROM public.story_rooms
  WHERE id::text ILIKE (lower(trim(p_code)) || '%')
     OR (legacy_code IS NOT NULL AND (lower(legacy_code) = lower(trim(p_code)) OR lower(legacy_code) ILIKE (lower(trim(p_code)) || '%')))
  ORDER BY created_at DESC
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Room not found';
  END IF;

  -- Ensure profile exists in public.profiles
  INSERT INTO public.profiles (id, username, avatar_url)
  VALUES (
    v_effective_user_id,
    coalesce(p_username, 'Director_' || substring(v_effective_user_id::text from 1 for 6)),
    coalesce(p_avatar_url, 'https://api.dicebear.com/7.x/bottts/png?seed=' || v_effective_user_id::text)
  )
  ON CONFLICT (id) DO UPDATE SET
    username = coalesce(excluded.username, public.profiles.username),
    avatar_url = coalesce(excluded.avatar_url, public.profiles.avatar_url);

  -- Add to room_members if not present
  INSERT INTO public.room_members (room_id, user_id)
  VALUES (v_room.id, v_effective_user_id)
  ON CONFLICT (room_id, user_id) DO NOTHING;

  -- If room is in lobby and user not in turn order, add to turn_order
  IF v_room.status = 'lobby' AND NOT (v_effective_user_id = ANY(v_room.turn_order)) THEN
    UPDATE public.story_rooms
    SET turn_order = array_append(turn_order, v_effective_user_id)
    WHERE id = v_room.id;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'room_id', v_room.id,
    'room', row_to_json(v_room)
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 5. Open RLS policies to allow anon/authenticated guests to participate smoothly
DROP POLICY IF EXISTS "Users can create rooms" ON public.story_rooms;
CREATE POLICY "Users can create rooms" ON public.story_rooms FOR INSERT WITH CHECK (true);

DROP POLICY IF EXISTS "Members can view room" ON public.story_rooms;
CREATE POLICY "Members can view room" ON public.story_rooms FOR SELECT USING (true);

DROP POLICY IF EXISTS "Host or members can update room" ON public.story_rooms;
CREATE POLICY "Host or members can update room" ON public.story_rooms FOR UPDATE USING (true);

DROP POLICY IF EXISTS "Users can insert own profile" ON public.profiles;
CREATE POLICY "Users can insert own profile" ON public.profiles FOR INSERT WITH CHECK (true);

DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
CREATE POLICY "Users can update own profile" ON public.profiles FOR UPDATE USING (true);

DROP POLICY IF EXISTS "Members can join room" ON public.room_members;
CREATE POLICY "Members can join room" ON public.room_members FOR INSERT WITH CHECK (true);

DROP POLICY IF EXISTS "Members can view other room members" ON public.room_members;
CREATE POLICY "Members can view other room members" ON public.room_members FOR SELECT USING (true);
