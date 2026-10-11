const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { PGlite } = require('@electric-sql/pglite');
const alice = '10000000-0000-4000-8000-000000000001';
const bob = '20000000-0000-4000-8000-000000000002';
const room = '30000000-0000-4000-8000-000000000003';

test('crew members cannot read or overwrite each other’s personal pictures or storage objects', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
      CREATE SCHEMA auth; CREATE SCHEMA storage;
      CREATE TABLE auth.users(id uuid PRIMARY KEY);
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS
        $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      CREATE TABLE public.micro_scene_stories(room_id uuid, movie_id text,
        scene_clips jsonb DEFAULT '{}', custom_intro_image_url text, intro_image_url text, PRIMARY KEY(room_id,movie_id));
      ALTER TABLE public.micro_scene_stories ENABLE ROW LEVEL SECURITY;
      GRANT SELECT ON public.micro_scene_stories TO authenticated;
      CREATE POLICY crew_read ON public.micro_scene_stories FOR SELECT TO authenticated USING (true);
      CREATE TABLE storage.buckets(id text PRIMARY KEY, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
      CREATE TABLE storage.objects(bucket_id text, name text);
      ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
      CREATE POLICY broad_legacy_storage_read ON storage.objects FOR SELECT TO authenticated USING (true);
      GRANT USAGE ON SCHEMA auth, storage TO authenticated;
      GRANT SELECT ON storage.objects TO authenticated;
      CREATE FUNCTION storage.foldername(text) RETURNS text[] LANGUAGE sql AS
        $$ SELECT string_to_array($1, '/') $$;
    `);
    await db.query('INSERT INTO auth.users VALUES ($1),($2)', [alice, bob]);
    await db.query(`INSERT INTO micro_scene_stories(room_id,movie_id,scene_clips,custom_intro_image_url) VALUES ($1, 'movie_1',
      '{"1":{"clip_video_url":"film.mp4","reference_composition":{"person_image_url":"old-public-photo"}}}', 'old-public-photo')`, [room]);
    await db.exec(fs.readFileSync('supabase/migrations/20261011101119_private_personal_scene_pictures.sql', 'utf8'));
    const legacy = (await db.query('SELECT * FROM micro_scene_stories')).rows[0];
    assert.equal(legacy.custom_intro_image_url, null);
    assert.deepEqual(legacy.scene_clips, { '1': { clip_video_url: 'film.mp4', reference_image_urls: [] } });
    await assert.rejects(db.query("UPDATE micro_scene_stories SET custom_intro_image_url = 'public-photo'"), /custom_intro_picture_is_private/);
    assert.equal((await db.query('SELECT public FROM storage.buckets')).rows[0].public, false);
    for (const id of [alice, bob]) {
      const path = `${id}/${room}/photo.jpg`;
      await db.query("INSERT INTO personal_scene_pictures(user_id,room_id,movie_id,storage_path) VALUES ($1,$2,'movie_1',$3)", [id,room,path]);
      await db.query("INSERT INTO storage.objects VALUES ('personal-scene-pictures',$1)", [path]);
    }
    await db.exec('SET ROLE authenticated');
    for (const [id, other] of [[alice, bob], [bob, alice]]) {
      await db.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [id]);
      assert.deepEqual((await db.query('SELECT user_id FROM personal_scene_pictures')).rows, [{user_id: id}]);
      assert.equal((await db.query('SELECT * FROM personal_scene_pictures WHERE user_id=$1', [other])).rows.length, 0);
      assert.deepEqual((await db.query('SELECT name FROM storage.objects')).rows, [{ name: `${id}/${room}/photo.jpg` }]);
      await assert.rejects(db.query("UPDATE personal_scene_pictures SET storage_path='forged'"), /permission denied/);
      await assert.rejects(db.query('DELETE FROM personal_scene_pictures'), /permission denied/);
    }
    await db.exec('RESET ROLE; SET ROLE anon');
    await assert.rejects(db.query('SELECT * FROM personal_scene_pictures'), /permission denied/);
    await db.exec('RESET ROLE');
    await db.query('DELETE FROM micro_scene_stories WHERE room_id=$1', [room]);
    assert.equal((await db.query('SELECT * FROM personal_scene_pictures')).rows.length, 0);
  } finally { await db.close(); }
});
