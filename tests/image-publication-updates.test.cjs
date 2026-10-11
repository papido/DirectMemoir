const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { PGlite } = require('@electric-sql/pglite');

test('unchanged legacy photos do not block credits or scene updates; new unapproved images remain blocked', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE ROLE anon; CREATE ROLE authenticated;
      CREATE SCHEMA auth; CREATE SCHEMA moderation_private;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS
        $$ SELECT nullif(current_setting('request.jwt.claim.sub',true), '')::uuid $$;
      CREATE TABLE moderation_private.approved_images(url text PRIMARY KEY);
      CREATE TABLE profiles(id int PRIMARY KEY, avatar_url text, credits_balance int);
      CREATE TABLE story_rooms(id int PRIMARY KEY, reference_images text[], status text);
      CREATE TABLE micro_scene_stories(id int PRIMARY KEY, intro_image_url text, scene_inputs jsonb);
      INSERT INTO profiles VALUES(1, 'https://old.example/avatar.jpg', 3);
      INSERT INTO story_rooms VALUES(1, ARRAY['https://old.example/reference.jpg'], 'in_progress');
      INSERT INTO micro_scene_stories VALUES(1, 'https://old.example/intro.jpg', '{}');
      GRANT SELECT, INSERT, UPDATE ON profiles,story_rooms,micro_scene_stories TO authenticated;
    `);
    const original = fs.readFileSync('supabase/migrations/20261010025840_complete_ugc_safeguards.sql','utf8');
    await db.exec(original.slice(original.indexOf('CREATE FUNCTION moderation_private.image_urls('), original.indexOf('-- Preserve existing media')));
    await db.exec(original.slice(original.indexOf('CREATE FUNCTION moderation_private.enforce_approved_images()'), original.indexOf('CREATE TRIGGER approved_profile_images')));
    for (const table of ['profiles','story_rooms','micro_scene_stories']) {
      await db.exec(`CREATE TRIGGER check_images BEFORE INSERT OR UPDATE ON ${table}
        FOR EACH ROW EXECUTE FUNCTION moderation_private.enforce_approved_images();`);
    }
    await db.exec("SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001', false); SET ROLE authenticated;");
    // Reproduce the reported failure in ordinary generation writes.
    await assert.rejects(db.exec('UPDATE profiles SET credits_balance=credits_balance-1 WHERE id=1'), /Photo safety check required/);
    await assert.rejects(db.exec("UPDATE story_rooms SET status='generating_media' WHERE id=1"), /Photo safety check required/);
    await db.exec('RESET ROLE');
    await db.exec(fs.readFileSync('supabase/migrations/20261011103206_validate_only_new_image_publications.sql','utf8'));
    await db.exec('SET ROLE authenticated');
    await db.exec(`UPDATE profiles SET credits_balance=credits_balance-1 WHERE id=1;
      UPDATE story_rooms SET status='generating_media' WHERE id=1;
      UPDATE micro_scene_stories SET scene_inputs='{"1":"A new prompt"}' WHERE id=1;`);
    assert.equal((await db.query('SELECT credits_balance FROM profiles')).rows[0].credits_balance, 2);
    for (const sql of [
      "UPDATE profiles SET avatar_url='https://unapproved.example/new.jpg' WHERE id=1",
      "UPDATE story_rooms SET reference_images=ARRAY['https://storage.example/private.jpg?token=new'] WHERE id=1",
      "INSERT INTO story_rooms VALUES(2,ARRAY['https://old.example/reference.jpg'],'in_progress')",
      "UPDATE micro_scene_stories SET intro_image_url='https://unapproved.example/intro.jpg' WHERE id=1",
    ]) await assert.rejects(db.exec(sql), /Photo safety check required/);
    await db.exec('RESET ROLE');
    assert.equal((await db.query('SELECT * FROM moderation_private.approved_images')).rows.length, 0);
    await db.exec("INSERT INTO moderation_private.approved_images VALUES('https://checked.example/new.jpg'); SET ROLE authenticated;");
    await db.exec("UPDATE story_rooms SET reference_images=ARRAY['https://checked.example/new.jpg'] WHERE id=1");
    assert.deepEqual((await db.query('SELECT reference_images FROM story_rooms')).rows[0].reference_images, ['https://checked.example/new.jpg']);
  } finally { await db.close(); }
});
