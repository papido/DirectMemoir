const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { PGlite } = require('@electric-sql/pglite');

const admin = '10000000-0000-4000-8000-000000000001';
const reporter = '20000000-0000-4000-8000-000000000002';
const member = '30000000-0000-4000-8000-000000000003';
const outsider = '40000000-0000-4000-8000-000000000004';
const room = '50000000-0000-4000-8000-000000000005';
const turn = '60000000-0000-4000-8000-000000000006';

test('reports enforce verified-admin review, private evidence, restrictions and suspensions', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth;
      create function auth.uid() returns uuid language sql as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      grant usage on schema auth to authenticated, service_role;
      create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz, is_anonymous boolean default false);
      create table public.profiles(id uuid primary key, username text, avatar_url text);
      create table public.story_rooms(id uuid primary key, created_by uuid, title text, reference_images text[], final_video_url text);
      create table public.room_members(room_id uuid, user_id uuid, primary key(room_id,user_id));
      create table public.user_blocks(blocker_id uuid, blocked_id uuid, primary key(blocker_id,blocked_id));
      create table public.story_turns(id uuid primary key, room_id uuid, user_id uuid, turn_index int, scene_text text, clip_video_url text, created_at timestamptz default now());
      create table public.micro_scene_stories(room_id uuid, movie_id text, seed_text text, scene_clips jsonb, intro_image_url text, outro_image_url text, primary key(room_id,movie_id));
      create table public.generation_jobs(room_id uuid, status text, response jsonb, created_at timestamptz default now());
      alter table story_rooms enable row level security;
      alter table room_members enable row level security;
      alter table story_turns enable row level security;
      alter table micro_scene_stories enable row level security;
      create policy baseline_rooms on story_rooms for all to authenticated using(true) with check(true);
      create policy baseline_members on room_members for all to authenticated using(true) with check(true);
      create policy baseline_turns on story_turns for all to authenticated using(true) with check(true);
      create policy baseline_stories on micro_scene_stories for all to authenticated using(true) with check(true);
      grant select,insert,update,delete on story_rooms,room_members,story_turns,micro_scene_stories to authenticated;
      grant update(avatar_url), select on profiles to authenticated;
      create policy legacy_public_rooms on story_rooms for select to anon using(true);
      grant select on story_rooms to anon;
      insert into auth.users values
        ('${admin}', 'fauzankamadev@gmail.com', now(), false),
        ('${reporter}', 'reporter@example.com', now(), false),
        ('${member}', 'member@example.com', now(), false),
        ('${outsider}', 'outsider@example.com', null, false);
      insert into profiles values ('${member}', 'Reported member', 'https://example.com/avatar.jpg');
      insert into story_rooms values ('${room}', '${reporter}', 'Crew title', array['https://example.com/photo.jpg'], 'https://example.com/master.mp4');
      insert into room_members values ('${room}', '${reporter}'), ('${room}', '${member}');
      insert into story_turns values ('${turn}', '${room}', '${member}', 1, 'Server-saved scene', 'https://example.com/scene.mp4', now());
    `);
    await db.query('insert into micro_scene_stories values($1,$2,$3,$4,$5,$6)', [room,'movie_1','Movie plot',
      JSON.stringify({1:{user_id:member,scene_text:'Saved movie scene',clip_video_url:'https://example.com/movie.mp4',reference_image_urls:['https://example.com/ref.jpg']}}),
      'https://example.com/intro.jpg','https://example.com/outro.jpg']);
    await db.exec(fs.readFileSync('supabase/migrations/20261010023126_in_app_reports_and_admin_review.sql', 'utf8'));
    await db.exec(fs.readFileSync('supabase/migrations/20261010025840_complete_ugc_safeguards.sql', 'utf8'));
    const asUser = async (id) => {
      await db.exec('reset role');
      await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id]);
      await db.exec('set role authenticated');
    };
    const submit = (type = 'scene', movie = room, index = 1, target = null, photo = null) => db.query(
      'select submit_content_report($1,$2,$3,$4,$5,$6,$7,$8) as id',
      [room,type,'harassment','Please review this content',movie,index,target,photo],
    );
    const review = (id, action, note = 'Reviewed the saved evidence') => db.query(
      'select review_content_report($1,$2,$3)', [id,action,note],
    );
    await asUser(reporter);
    assert.equal((await db.query('select get_report_admin_access() as allowed')).rows[0].allowed, false);
    await assert.rejects(db.query('update story_rooms set reference_images=$1 where id=$2', [['https://unapproved.example/new.jpg'],room]), /Photo safety check required/);
    await assert.rejects(db.query('update profiles set avatar_url=$1 where id=$2', ['https://unapproved.example/new.jpg',member]), /Photo safety check required/);
    await assert.rejects(db.query('select approve_uploaded_image($1,$2)', ['https://unapproved.example/new.jpg',room]), /permission denied/);
    await db.exec('reset role');
    await db.query("select set_config('request.jwt.claim.sub','',false)");
    await db.query('insert into profiles values($1,$2,$3)',[reporter,'Reporter','https://unapproved.example/signup.jpg']);
    assert.match((await db.query('select avatar_url from profiles where id=$1',[reporter])).rows[0].avatar_url,/api.dicebear.com/);
    await db.exec('set role service_role');
    assert.equal((await db.query('select approve_uploaded_image($1,$2) as allowed', ['https://approved.example/new.jpg',room])).rows[0].allowed,true);
    await asUser(reporter);
    await db.query('update story_rooms set reference_images=$1 where id=$2',[['https://approved.example/new.jpg'],room]);
    const reportId = (await submit()).rows[0].id;
    assert.equal((await submit()).rows[0].id, reportId);
    assert.equal((await db.query('select * from content_reports')).rows.length, 0);
    await assert.rejects(review(reportId, 'dismiss'), /Admin access required/);
    await assert.rejects(db.query("update content_reports set status='dismissed'"), /permission denied/);
    await assert.rejects(db.query('select get_moderation_access_for_user($1,$2)', [member,room]), /permission denied/);
    const memberReport = (await submit('member', null, null, member)).rows[0].id;
    const photoReport = (await submit('photo', 'movie_1', null, null, 'intro')).rows[0].id;
    await assert.rejects(submit('scene', 'movie_1', 2), /scene is no longer available/);
    await asUser(outsider);
    await assert.rejects(submit(), /only report content from your crews/);
    await asUser(admin);
    assert.equal((await db.query('select get_report_admin_access() as allowed')).rows[0].allowed, true);
    const saved = (await db.query('select * from content_reports where id=$1', [reportId])).rows[0];
    assert.equal(saved.evidence.scene.scene_text, 'Server-saved scene');
    assert.equal(saved.target_user_id, member);
    await db.exec('reset role');
    await db.query('insert into user_blocks values($1,$2)', [reporter,member]);
    await asUser(reporter);
    assert.equal((await db.query('select * from story_rooms')).rows.length, 0, 'blocks hide existing shared rooms');
    assert.equal((await db.query('select * from story_turns')).rows.length, 0);
    assert.equal((await db.query('select * from micro_scene_stories')).rows.length, 0);
    assert.equal((await db.query('select * from room_members')).rows.length, 0);
    assert.equal((await db.query('select * from get_my_blocked_users()')).rows[0].user_id, member);
    await assert.rejects(db.query('insert into room_members values($1,$2)',[room,outsider]), /blocked relationship/);
    await asUser(member);
    assert.equal((await db.query('select * from story_rooms')).rows.length, 0, 'block enforcement is reciprocal');
    assert.equal((await db.query('select * from get_my_blocked_users()')).rows.length, 0, 'blocked list is private');
    await db.exec('reset role; set role service_role');
    assert.equal((await db.query('select get_moderation_access_for_user($1,$2) as allowed',[member,room])).rows[0].allowed, false);
    await db.exec('reset role');
    await db.query('delete from user_blocks where blocker_id=$1',[reporter]);
    await asUser(reporter);
    assert.equal((await db.query('select * from story_rooms')).rows.length, 1, 'unblocking restores existing rooms');
    await assert.rejects(db.query('select begin_report_media_removal($1,$2)', [reportId,'Remove prohibited media']), /Admin access required/);
    await asUser(admin);
    assert.equal((await db.query('select evidence from content_reports where id=$1',[photoReport])).rows[0].evidence.media, 'https://example.com/intro.jpg');
    await assert.rejects(review(reportId, 'dismiss', ' '), /Add a review note/);
    await review(reportId, 'review');
    await review(reportId, 'restrict_room');
    await asUser(reporter);
    assert.equal((await db.query('select * from story_rooms')).rows.length, 0);
    assert.equal((await db.query('select * from story_turns')).rows.length, 0);
    assert.equal((await db.query('select * from micro_scene_stories')).rows.length, 0);
    await assert.rejects(db.query('insert into room_members values($1,$2)',[room,outsider]), /restricted by moderation/);
    await db.exec('reset role');
    await assert.rejects(db.query("update story_rooms set title='Bypass' where id=$1",[room]), /restricted by moderation/);
    await asUser(admin);
    await review(reportId, 'restore_room');
    await review(memberReport, 'suspend_user');
    await asUser(member);
    assert.equal((await db.query('select * from story_rooms')).rows.length, 0);
    await assert.rejects(db.query('insert into room_members values($1,$2)',[room,outsider]), /suspended by moderation/);
    await db.exec('reset role; set role service_role');
    assert.equal((await db.query('select get_moderation_access_for_user($1,$2) as allowed',[member,room])).rows[0].allowed, false);
    await asUser(admin);
    await review(memberReport, 'restore_user');
    await review(reportId, 'dismiss');
    const history = (await db.query('select action from report_review_actions where report_id=$1 order by created_at',[reportId])).rows.map(x=>x.action);
    assert.deepEqual(history, ['review','restrict_room','restore_room','dismiss']);
    await assert.rejects(db.query('delete from report_review_actions'), /permission denied/);
    assert.equal((await db.query('select begin_report_media_removal($1,$2) as room',[reportId,'Remove prohibited media'])).rows[0].room, room);
    assert.equal((await db.query('select status from content_reports where id=$1',[reportId])).rows[0].status, 'reviewing');
    await assert.rejects(review(reportId,'restore_room'), /cannot be restored/);
    await assert.rejects(db.query('select finish_report_media_removal($1)',[room]), /permission denied/);
    await db.exec('reset role; set role service_role');
    await db.query('select finish_report_media_removal($1)',[room]);
    await db.query('select finish_report_media_removal($1)',[room]);
    await asUser(admin);
    assert.equal((await db.query('select status,last_action from content_reports where id=$1',[reportId])).rows[0].last_action, 'remove_media');
    await db.query('select begin_report_media_removal($1,$2)',[reportId,'Retry completed removal']);
    assert.equal((await db.query('select status from content_reports where id=$1',[reportId])).rows[0].status,'actioned');
    assert.equal((await db.query("select count(*)::int as count from report_review_actions where action='remove_media'")).rows[0].count, 1, 'completion is idempotent');
    await assert.rejects(review(reportId,'restore_room'), /cannot be restored/);
    await db.exec('reset role');
    await db.query('update auth.users set email_confirmed_at=null where id=$1',[admin]);
    await asUser(admin);
    assert.equal((await db.query('select get_report_admin_access() as allowed')).rows[0].allowed, false);
    assert.equal((await db.query('select * from content_reports')).rows.length, 0);
    await assert.rejects(review(reportId, 'dismiss'), /Admin access required/);
    await db.exec('reset role; set role anon');
    assert.equal((await db.query('select * from story_rooms')).rows.length, 0, 'public lobby policies cannot bypass moderation');
    await assert.rejects(submit(), /permission denied/);
  } finally { await db.close(); }
});
