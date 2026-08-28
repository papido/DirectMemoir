-- ==============================================================================
-- CineRelay Seed Data for Showcase & Development
-- ==============================================================================

-- Sample profiles
insert into public.profiles (id, username, avatar_url, credits_balance)
values 
  ('00000000-0000-0000-0000-000000000001', 'NeonRider', 'https://api.dicebear.com/7.x/bottts/png?seed=NeonRider', 5),
  ('00000000-0000-0000-0000-000000000002', 'CyberPunkette', 'https://api.dicebear.com/7.x/bottts/png?seed=CyberPunkette', 3),
  ('00000000-0000-0000-0000-000000000003', 'RetroSynth', 'https://api.dicebear.com/7.x/bottts/png?seed=RetroSynth', 2)
on conflict (id) do nothing;

-- Sample Completed Room
insert into public.story_rooms (
  id,
  title,
  genre,
  bpm,
  musical_key,
  created_by,
  turn_order,
  status,
  final_song_url,
  final_video_url
)
values (
  '11111111-1111-1111-1111-111111111111',
  'Midnight Run 2084',
  '80s Synthwave',
  128,
  'D Minor',
  '00000000-0000-0000-0000-000000000001',
  array['00000000-0000-0000-0000-000000000001'::uuid, '00000000-0000-0000-0000-000000000002'::uuid, '00000000-0000-0000-0000-000000000003'::uuid],
  'completed',
  'https://cdn.pixabay.com/download/audio/2022/05/27/audio_1808fbf07a.mp3?filename=synthwave-80s-110045.mp3',
  'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4'
)
on conflict (id) do nothing;

-- Sample Turns for Completed Room
insert into public.story_turns (room_id, user_id, turn_index, scene_text, generated_lyrics, clip_video_url)
values
  (
    '11111111-1111-1111-1111-111111111111',
    '00000000-0000-0000-0000-000000000001',
    1,
    'Rain pours down against chrome skyscrapers as a lone hover-car engines ignite with neon magenta exhaust.',
    'Chrome skyline beneath the rain, neon fire running in my veins',
    'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4'
  ),
  (
    '11111111-1111-1111-1111-111111111111',
    '00000000-0000-0000-0000-000000000002',
    2,
    'The driver accelerates through the cyber-highway, dodging surveillance drones under flashing billboards.',
    'Laser eyes across the grid, chasing ghosts of what we did',
    'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerEscapes.mp4'
  ),
  (
    '11111111-1111-1111-1111-111111111111',
    '00000000-0000-0000-0000-000000000003',
    3,
    'Breaking through the cloud barrier into the dawn light, the city shines below in golden retro glory.',
    'Through the clouds we reach the light, living past the endless night',
    'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerFun.mp4'
  )
on conflict (id) do nothing;
