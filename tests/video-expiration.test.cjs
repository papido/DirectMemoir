const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");
const { PGlite } = require("@electric-sql/pglite");

const exportsObject = {};
vm.runInNewContext(
  ts.transpileModule(fs.readFileSync("src/utils/videoExpiration.ts", "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  }).outputText,
  { exports: exportsObject, Date },
);

test("database scene expiry overrides timestamp fallback", () => {
  const databaseExpiry = "2026-10-03T06:00:00.000Z";
  const actual = exportsObject.sceneVideoExpirationTime({
    videoExpiresAt: databaseExpiry,
    lastSceneRenderedAt: "2026-01-01T00:00:00.000Z",
  });
  assert.equal(actual, Date.parse(databaseExpiry));
});

test("legacy scenes fall back to seven days after generation", () => {
  const renderedAt = "2026-09-26T06:00:00.000Z";
  const actual = exportsObject.sceneVideoExpirationTime({
    videoExpiresAt: null,
    lastSceneRenderedAt: renderedAt,
  });
  assert.equal(actual, Date.parse(renderedAt) + 7 * 24 * 60 * 60 * 1000);
});

test("days-left label is calculated from database expiry", () => {
  const label = exportsObject.sceneStorageLabel({
    videoExpiresAt: "2026-09-28T18:00:00.000Z",
    lastSceneRenderedAt: "2026-01-01T00:00:00.000Z",
    now: Date.parse("2026-09-26T06:00:00.000Z"),
  });
  assert.equal(label, "3 days left");
});

test("freshly rendered scene retains seven days when the room snapshot is stale", () => {
  const movie = {
    last_scene_rendered_at: "2026-09-28T12:00:00.000Z",
    video_expires_at: "2026-10-05T12:00:00.000Z",
  };
  const room = {
    last_scene_rendered_at: "2026-09-27T08:00:00.000Z",
    video_expires_at: "2026-10-04T08:00:00.000Z",
  };
  const latest = exportsObject.latestSceneExpiration(movie, room);
  assert.equal(latest.video_expires_at, movie.video_expires_at);
  assert.equal(
    exportsObject.sceneStorageLabel({
      videoExpiresAt: latest.video_expires_at,
      lastSceneRenderedAt: latest.last_scene_rendered_at,
      now: Date.parse("2026-09-28T12:01:00.000Z"),
    }),
    "7 days left",
  );
  assert.equal(exportsObject.latestSceneExpiration(room, movie).video_expires_at, movie.video_expires_at);
});

test("latest retention migration never deletes storage metadata directly", () => {
  const sql = fs.readFileSync(
    "supabase/migrations/20260926062938_preserve_scene_video_expiration.sql",
    "utf8",
  );
  assert.doesNotMatch(sql, /delete\s+from\s+storage\.objects/i);
  assert.match(
    sql,
    /video_expires_at\s*=\s*last_scene_rendered_at\s*\+\s*interval\s*'7 days'/i,
  );
});

test("retention migration preserves the master while clearing expired scenes", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role;
      create table public.story_rooms (
        id uuid primary key,
        project_type text,
        last_scene_rendered_at timestamptz,
        video_expires_at timestamptz,
        block_video_urls text[],
        final_video_url text
      );
      create table public.story_turns (
        room_id uuid,
        clip_video_url text,
        watermarked_clip_url text,
        shot_1_video_url text,
        shot_2_video_url text
      );
    `);
    const roomId = "30000000-0000-4000-8000-000000000003";
    const masterUrl =
      "https://media.example/rooms/r/movies/m/master_film_1.mp4";
    await db.query(
      `insert into public.story_rooms
       (id, project_type, last_scene_rendered_at, block_video_urls, final_video_url)
       values ($1, 'micro_scene', '2020-01-01T00:00:00Z', array['scene.mp4'], $2)`,
      [roomId, masterUrl],
    );
    await db.query(
      "insert into public.story_turns(room_id, clip_video_url) values ($1, 'scene.mp4')",
      [roomId],
    );
    await db.exec(
      fs.readFileSync(
        "supabase/migrations/20260926062938_preserve_scene_video_expiration.sql",
        "utf8",
      ),
    );
    await db.query("select * from public.cleanup_expired_videos()");
    const result = (
      await db.query(
        `select r.video_expires_at, r.block_video_urls, r.final_video_url,
                t.clip_video_url
         from public.story_rooms r
         join public.story_turns t on t.room_id = r.id
         where r.id = $1`,
        [roomId],
      )
    ).rows[0];
    assert.equal(result.final_video_url, masterUrl);
    assert.deepEqual(result.block_video_urls, []);
    assert.equal(result.clip_video_url, null);
    assert.equal(
      new Date(result.video_expires_at).toISOString(),
      "2020-01-08T00:00:00.000Z",
    );
  } finally {
    await db.close();
  }
});


test("story pictures expire seven days after their own upload, including retakes", () => {
  const uploadedAt = Date.parse("2026-10-27T12:00:00Z");
  const url = `https://media.example/rooms/crew/movies/movie/intro_${uploadedAt}_abc.jpg`;
  assert.equal(exportsObject.storyPictureExpirationTime(url), uploadedAt + 7 * 86400000);
  assert.equal(exportsObject.storyPictureExpirationTime(url.replace("intro_", "outro_")), uploadedAt + 7 * 86400000);
  assert.equal(exportsObject.storyPictureExpirationTime("https://media.example/intro_legacy.jpg"), null);
  assert.equal(exportsObject.storyPictureExpirationTime(null), null);
});

test("a live master keeps a movie after its scene videos expire", () => {
  const now = Date.parse("2026-10-27T12:00:00Z");
  assert.equal(exportsObject.allMovieVideosExpired(now - 1, now + 1, now), false);
  assert.equal(exportsObject.allMovieVideosExpired(now - 1, now, now), true);
});

test("master cuts expire 30 days after stitching", () => {
  const stitchedAt = "2026-10-01T12:00:00Z";
  const stitchedAtMs = Date.parse(stitchedAt);
  assert.equal(
    exportsObject.masterVideoExpirationTime(stitchedAt),
    stitchedAtMs + 30 * 24 * 60 * 60 * 1000,
  );
  assert.equal(
    exportsObject.masterStorageLabel(null),
    "Stored for 30 days after stitching",
  );
});

test("scene-only movies expire immediately with their last video, while new movies stay", () => {
  const now = Date.parse("2026-10-27T12:00:00Z");
  assert.equal(exportsObject.allMovieVideosExpired(now, null, now), true);
  assert.equal(exportsObject.allMovieVideosExpired(null, now, now), true);
  assert.equal(exportsObject.allMovieVideosExpired(now + 1, null, now), false);
  assert.equal(exportsObject.allMovieVideosExpired(null, null, now), false);
});
