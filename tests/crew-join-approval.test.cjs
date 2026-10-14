const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { PGlite } = require('@electric-sql/pglite');

test('crew joins require an existing member decision, cannot bypass approval, and respect capacity', async () => {
  const db = new PGlite();
  const owner = '10000000-0000-4000-8000-000000000001';
  const member = '20000000-0000-4000-8000-000000000002';
  const applicant = '30000000-0000-4000-8000-000000000003';
  const second = '40000000-0000-4000-8000-000000000004';
  const room = '50000000-0000-4000-8000-000000000005';
  const asUser = async (id) => {
    await db.exec('reset role');
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id]);
    await db.exec('set role authenticated');
  };
  const request = (id) => db.query('select join_room_v2($1,$2,$3,null) as result', [room.slice(0, 8), id, 'Applicant']);
  const review = (id, approve) => db.query('select review_crew_join($1,$2,$3)', [room, id, approve]);
  try {
    await db.exec(`
      create role anon; create role authenticated; create schema auth; create schema moderation_private;
      grant usage on schema auth, moderation_private to authenticated;
      create function auth.uid() returns uuid language sql as $$
        select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
      $$;
      create table auth.users(id uuid primary key);
      create table profiles(id uuid primary key, username text, avatar_url text);
      create table story_rooms(id uuid primary key, created_by uuid, legacy_code text, status text, turn_order uuid[], created_at timestamptz default now());
      create table room_members(room_id uuid, user_id uuid, primary key(room_id,user_id));
      create table moderation_private.suspended_users(user_id uuid primary key);
      create table moderation_private.media_removals(room_id uuid primary key);
      create function moderation_private.room_available(p_room_id uuid, p_user_id uuid) returns boolean
        language sql security definer set search_path = '' as $$
          select p_user_id is not null and not exists(select 1 from moderation_private.suspended_users where user_id=p_user_id)
        $$;
      alter table room_members enable row level security;
      create policy members_read on room_members for select to authenticated using(true);
      create policy members_insert on room_members for insert to authenticated with check(user_id=auth.uid());
      create policy members_leave on room_members for delete to authenticated using(user_id=auth.uid());
      grant select,insert,delete on room_members to authenticated;
      grant select on story_rooms,profiles to authenticated;
    `);
    for (const id of [owner, member, applicant, second]) {
      await db.query('insert into auth.users values($1)', [id]);
      await db.query('insert into profiles values($1,$2,null)', [id, id === applicant ? 'Real username' : 'Director']);
    }
    await db.query("insert into story_rooms(id,created_by,legacy_code,status,turn_order) values($1,$2,'MYCREW','lobby',array[$2,$3]::uuid[])", [room, owner, member]);
    await db.query('insert into room_members values($1,$2),($1,$3)', [room, owner, member]);
    const capacity = fs.readFileSync('supabase/migrations/20261010054505_personal_blocks_keep_crews_accessible.sql', 'utf8');
    await db.exec(capacity.slice(capacity.indexOf('CREATE OR REPLACE FUNCTION public.enforce_room_member_limit()'), capacity.indexOf('CREATE OR REPLACE FUNCTION public.join_room_v2(')));
    await db.exec('create trigger member_limit before insert on room_members for each row execute function public.enforce_room_member_limit()');
    await db.exec(fs.readFileSync('supabase/migrations/20261014074008_require_crew_join_approval.sql', 'utf8'));

    await asUser(applicant);
    const pending = (await request(applicant)).rows[0].result;
    assert.equal(pending.pending, true);
    assert.equal(pending.room, undefined, 'pending response must not expose crew content');
    assert.equal((await db.query('select count(*)::int as count from room_members')).rows[0].count, 2);
    await assert.rejects(db.query('insert into room_members values($1,$2)', [room, applicant]), /requires approval/);
    await assert.rejects(db.query('select * from get_pending_crew_joins($1)', [room]), /Crew membership required/);
    await assert.rejects(review(applicant, true), /Crew membership required/);
    await assert.rejects(request(second), /Unauthorized/);
    await assert.rejects(db.query('select * from moderation_private.crew_join_requests'), /permission denied/);

    await asUser(second);
    await request(second);
    await asUser(member);
    const queue = (await db.query('select * from get_pending_crew_joins($1)', [room])).rows;
    assert.equal(queue.length, 2);
    assert.equal(queue.find((row) => row.user_id === applicant).username, 'Real username');
    await review(applicant, true);
    assert.equal((await db.query('select count(*)::int as count from room_members')).rows[0].count, 3);
    assert.ok((await db.query('select turn_order from story_rooms where id=$1', [room])).rows[0].turn_order.includes(applicant));
    await assert.rejects(review(second, true), /crew_limit_reached/);
    await db.exec('reset role');
    assert.equal((await db.query('select status from moderation_private.crew_join_requests where user_id=$1', [second])).rows[0].status, 'pending');
    await asUser(owner);
    await review(second, false);
    await assert.rejects(review(second, true), /already been reviewed/);
    await asUser(second);
    assert.equal((await db.query('select get_my_crew_join_status($1) as status', [room])).rows[0].status, 'rejected');

    await asUser(applicant);
    assert.equal((await request(applicant)).rows[0].result.success, true, 'approved member can enter without another request');
    await db.query('delete from room_members where room_id=$1 and user_id=$2', [room, applicant]);
    await assert.rejects(db.query('insert into room_members values($1,$2)', [room, applicant]), /requires approval/);
    assert.equal((await request(applicant)).rows[0].result.pending, true, 'leaving requires fresh approval to rejoin');
    await asUser(member);
    await review(applicant, true);

    await asUser(owner);
    const newRoom = '60000000-0000-4000-8000-000000000006';
    await db.exec('reset role');
    await db.query("insert into story_rooms(id,created_by,status) values($1,$2,'lobby')", [newRoom, owner]);
    await asUser(owner);
    await db.query('insert into room_members values($1,$2)', [newRoom, owner]);
    assert.equal((await db.query('select count(*)::int as count from room_members where room_id=$1', [newRoom])).rows[0].count, 1, 'room creator can create a crew without requesting approval');

    await db.exec('reset role');
    await db.query('insert into moderation_private.suspended_users values($1)', [second]);
    await asUser(second);
    await assert.rejects(request(second), /unavailable to your account/);
    await db.exec('reset role');
    await db.exec(fs.readFileSync('supabase/migrations/20261014081610_allow_suspended_accounts_to_join_crews.sql', 'utf8'));
    await db.query('delete from room_members where room_id=$1 and user_id=$2', [room, applicant]);
    await asUser(second);
    assert.equal((await request(second)).rows[0].result.pending, true, 'suspended accounts can request approval');
    await asUser(owner);
    assert.ok((await db.query('select * from get_pending_crew_joins($1)', [room])).rows.some((row) => row.user_id === second));
    await review(second, true);
    assert.ok((await db.query('select user_id from room_members where room_id=$1', [room])).rows.some((row) => row.user_id === second), 'suspended applicant can be approved by a crew member');
    await db.exec('reset role');
    await db.query('insert into moderation_private.media_removals values($1)', [room]);
    await asUser(second);
    await assert.rejects(request(second), /unavailable to your account/, 'legacy permanent crew takedowns still prevent joining');
    await db.exec('reset role; set role anon');
    await assert.rejects(db.query('select * from get_pending_crew_joins($1)', [room]), /permission denied/);

    await db.exec('reset role');
    await db.exec(fs.readFileSync('supabase/migrations/20261014082334_restore_four_member_crew_approval_limit.sql', 'utf8'));
    await db.query('delete from moderation_private.media_removals where room_id=$1', [room]);
    const fifth = '70000000-0000-4000-8000-000000000007';
    await db.query('insert into auth.users values($1)', [fifth]);
    await asUser(applicant);
    assert.equal((await request(applicant)).rows[0].result.pending, true, 'fourth applicant can request entry');
    await asUser(fifth);
    assert.equal((await request(fifth)).rows[0].result.pending, true);
    await asUser(member);
    await review(applicant, true);
    assert.equal((await db.query('select count(*)::int as count from room_members where room_id=$1', [room])).rows[0].count, 4, 'fourth crew member can be approved');
    await assert.rejects(review(fifth, true), /crew_limit_reached/, 'fifth approval is rejected');
    await asUser(fifth);
    assert.equal((await request(fifth)).rows[0].result.error, 'crew_limit_reached', 'full crew refuses further requests');
    assert.equal((await db.query('select get_my_crew_join_status($1) as status', [room])).rows[0].status, 'pending', 'failed approval does not consume the request');

    await db.exec('reset role');
    await db.exec(`
      alter table profiles add column credits_balance integer default 0;
      create table public.user_blocks(blocker_id uuid, blocked_id uuid);
      create table public.content_reports(room_id uuid, target_type text, target_user_id uuid, status text);
      create table public.story_turns(room_id uuid, user_id uuid, scene_text text);
      create table public.micro_scene_stories(room_id uuid);
      alter table story_rooms enable row level security;
      alter table story_turns enable row level security;
      alter table micro_scene_stories enable row level security;
      create policy baseline_rooms on story_rooms for select to authenticated using(true);
      create policy baseline_turns on story_turns for select to authenticated using(true);
      create policy baseline_stories on micro_scene_stories for select to authenticated using(true);
      grant select on story_turns,micro_scene_stories to authenticated;
      create function public.block_crew_member(uuid,uuid) returns void language sql as $$ select $$;
      grant execute on function public.block_crew_member(uuid,uuid) to authenticated;
    `);
    await db.query('insert into user_blocks values($1,$2)', [member, applicant]);
    await db.query("insert into content_reports values($1,'scene',$2,'new')", [room, second]);
    await db.query("insert into story_turns values($1,$2,'Existing contribution')", [room, applicant]);
    await db.query('update profiles set credits_balance=2 where id=$1', [member]);
    await db.exec(fs.readFileSync('supabase/migrations/20261014134737_replace_personal_blocks_with_host_kick.sql', 'utf8'));
    await asUser(member);
    assert.equal((await db.query('select share_crew_credit($1,$2) as result', [room, applicant])).rows[0].result.success, true, 'legacy blocks no longer prevent sharing credits');
    const hidden = (await db.query('select moderation_private.list_hidden_crew_members($1) as user_id', [room])).rows.map((row) => row.user_id);
    assert.deepEqual(hidden, [second], 'reports still hide content but legacy personal blocks do not');
    await assert.rejects(db.query('select block_crew_member($1,$2)', [room, applicant]), /permission denied/, 'personal block API is retired');
    await assert.rejects(db.query('select kick_crew_member($1,$2)', [room, applicant]), /Only the host/, 'ordinary members cannot kick others');
    await asUser(owner);
    await assert.rejects(db.query('select kick_crew_member($1,$2)', [room, owner]), /host cannot be kicked/);
    await db.query('select kick_crew_member($1,$2)', [room, applicant]);
    assert.ok(!(await db.query('select turn_order from story_rooms where id=$1', [room])).rows[0].turn_order.includes(applicant));
    assert.equal((await db.query('select scene_text from story_turns where room_id=$1', [room])).rows[0].scene_text, 'Existing contribution', 'kicking preserves media and story contributions');
    await asUser(applicant);
    assert.equal((await db.query('select * from story_rooms where id=$1', [room])).rows.length, 0, 'kicked member cannot read crew');
    assert.equal((await db.query('select * from story_turns where room_id=$1', [room])).rows.length, 0, 'kicked member cannot read scenes');
    assert.equal((await db.query('select * from room_members where room_id=$1', [room])).rows.length, 0, 'kicked member cannot read roster');
    await assert.rejects(db.query('select share_crew_credit($1,$2)', [room, member]), /Sender must be a member/, 'kicked member cannot share credits');
    await assert.rejects(db.query('insert into room_members values($1,$2)', [room, applicant]), /requires approval/, 'kick revokes prior approval');
    assert.equal((await request(applicant)).rows[0].result.pending, true, 'kicked member needs fresh approval to rejoin');

    await db.exec('reset role; alter table story_rooms add column current_turn_user_id uuid');
    await db.exec(fs.readFileSync('supabase/migrations/20261014225644_allow_crew_members_to_kick_each_other.sql', 'utf8'));
    await asUser(applicant);
    await assert.rejects(db.query('select kick_crew_member($1,$2)', [room, member]), /Crew membership required/, 'a removed member cannot retaliate');
    await asUser(fifth);
    await assert.rejects(db.query('select kick_crew_member($1,$2)', [room, owner]), /Crew membership required/, 'outsiders cannot kick a host');
    await asUser('');
    await assert.rejects(db.query('select kick_crew_member($1,$2)', [room, owner]), /Authentication required/);
    await db.exec('reset role; set role anon');
    await assert.rejects(db.query('select kick_crew_member($1,$2)', [room, owner]), /permission denied/);
    await asUser(second);
    await assert.rejects(db.query('select kick_crew_member($1,$2)', [room, member]), /unavailable/, 'suspended members cannot moderate a crew');
    await asUser(member);
    await assert.rejects(db.query('select kick_crew_member($1,$2)', [room, member]), /Choose another/, 'self-kicks cannot orphan a crew');
    await assert.rejects(db.query('select kick_crew_member($1,$2)', [room, fifth]), /no longer in the crew/, 'the target must belong to the same crew');
    await assert.rejects(db.query('select kick_crew_member($1,$2)', [newRoom, owner]), /Crew membership required/, 'membership in one crew grants no access to another');
    await db.exec('reset role');
    await db.query('insert into moderation_private.media_removals values($1)', [room]);
    await asUser(member);
    await assert.rejects(db.query('select kick_crew_member($1,$2)', [room, owner]), /unavailable/, 'taken-down crews cannot be moderated by members');
    await db.exec('reset role');
    await db.query('delete from moderation_private.media_removals where room_id=$1', [room]);
    await db.query('update story_rooms set current_turn_user_id=$2 where id=$1', [room, second]);
    await asUser(member);
    await db.query('select kick_crew_member($1,$2)', [room, second]);
    let savedRoom = (await db.query('select * from story_rooms where id=$1', [room])).rows[0];
    assert.equal(savedRoom.created_by, owner, 'kicking an ordinary member does not change the host');
    assert.equal(savedRoom.current_turn_user_id, member, 'a removed member cannot hold the current turn');
    await db.query('select kick_crew_member($1,$2)', [room, owner]);
    savedRoom = (await db.query('select * from story_rooms where id=$1', [room])).rows[0];
    assert.equal(savedRoom.created_by, member, 'a member who kicks the host becomes the new host');
    assert.ok(!savedRoom.turn_order.includes(owner));
    assert.equal((await db.query('select scene_text from story_turns where room_id=$1', [room])).rows[0].scene_text, 'Existing contribution', 'ownership transfer preserves existing contributions');
    await asUser(owner);
    assert.equal((await db.query('select * from story_rooms where id=$1', [room])).rows.length, 0, 'removed host loses creator-based read access');
    assert.equal((await db.query('select * from room_members where room_id=$1', [room])).rows.length, 0, 'removed host cannot read the roster');
    await assert.rejects(db.query('select kick_crew_member($1,$2)', [room, member]), /Crew membership required/, 'former host cannot kick the replacement host');
    await assert.rejects(db.query('insert into room_members values($1,$2)', [room, owner]), /requires approval/, 'former host cannot use the creator approval exemption');
    assert.equal((await request(owner)).rows[0].result.pending, true, 'the former host must request approval to rejoin');
    await asUser(member);
    await review(owner, true);
    await asUser(owner);
    await db.query('select kick_crew_member($1,$2)', [room, member]);
    assert.equal((await db.query('select created_by from story_rooms where id=$1', [room])).rows[0].created_by, owner, 'ownership can transfer again after a valid rejoin');
  } finally { await db.close(); }
});
