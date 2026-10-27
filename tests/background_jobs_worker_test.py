import importlib.util
import sys
import unittest
from pathlib import Path
from unittest.mock import patch
from types import SimpleNamespace


with patch.dict(sys.modules, {"modal": None}):
    spec = importlib.util.spec_from_file_location("background_worker", Path(__file__).parents[1] / "serverless-gpu/ffmpeg_pipeline_worker.py")
    worker = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(worker)


class BackgroundWorkerTests(unittest.TestCase):
    def job(self, kind="scene"):
        return {"id": "same-metered-id", "room_id": "room", "movie_id": "movie_1", "kind": kind,
                "scene_index": 2, "payload": {"roomId": "room", "movieId": "movie_1", "storyPlot": "A mystery"}}

    def test_scene_submission_finishes_without_an_app_connection(self):
        states = iter([None, {"status": "reserved"}, {"status": "succeeded", "response": {"success": True, "blockVideoUrl": "scene.mp4"}}])
        requests = []
        result = worker.execute_background_job(self.job(), lambda name, body: requests.append((name, body)) or {"status": "in_progress"},
            lambda: next(states), lambda _: None, lambda: None, sleep=lambda _: None)
        self.assertEqual(result["blockVideoUrl"], "scene.mp4")
        self.assertEqual(len(requests), 1)
        self.assertEqual(requests[0][1]["requestId"], "same-metered-id")

    def test_first_admission_is_immediate_when_a_fresh_worker_clock_starts_at_zero(self):
        clock = [0.0]
        submissions = []
        def invoke(_name, _payload):
            submissions.append(clock[0])
            return {"success": True, "blockVideoUrl": "scene.mp4"}
        def sleep(seconds):
            clock[0] += seconds
        with patch.object(worker.time, "monotonic", side_effect=lambda: clock[0]):
            result = worker.execute_background_job(self.job(), invoke, lambda: None,
                lambda _: None, lambda: None, sleep=sleep)
        self.assertEqual(submissions, [0.0], "the retry interval must not delay the first render")
        self.assertEqual(result["blockVideoUrl"], "scene.mp4")

    def test_ambiguous_submission_still_waits_between_retries_at_a_zero_clock(self):
        clock = [0.0]
        submissions = []
        def invoke(_name, _payload):
            submissions.append(clock[0])
            if len(submissions) == 1:
                raise RuntimeError("Connection interrupted")
            return {"success": True, "blockVideoUrl": "scene.mp4"}
        def sleep(seconds):
            clock[0] += seconds
        with patch.object(worker.time, "monotonic", side_effect=lambda: clock[0]):
            worker.execute_background_job(self.job(), invoke, lambda: None,
                lambda _: None, lambda: None, sleep=sleep)
        self.assertEqual(submissions, [0.0, 30.0])

    def test_completed_generation_is_recovered_without_starting_another_render(self):
        result = worker.execute_background_job(self.job("stitch"), lambda *_: self.fail("must not resubmit"),
            lambda: {"status": "succeeded", "response": {"masterVideoUrl": "final.mp4"}}, lambda _: None, lambda: None)
        self.assertEqual(result["masterVideoUrl"], "final.mp4")

    def test_postgres_timestamp_fractional_precision_is_supported_by_the_worker_parser(self):
        for fraction in ("", ".7", ".78", ".782", ".7826", ".78266", ".782660"):
            for zone in ("Z", "+00:00"):
                with self.subTest(fraction=fraction, zone=zone):
                    parsed = worker.parse_database_timestamp("2026-10-21T04:48:26" + fraction + zone)
                    self.assertEqual(parsed.microsecond, int(fraction[1:].ljust(6, "0") or "0"))
                    self.assertEqual(parsed.utcoffset().total_seconds(), 0)

    def test_short_fraction_reserved_timestamp_does_not_crash_before_completion(self):
        from datetime import datetime, timezone
        updates = []
        job = {**self.job(), "user_id": "actor"}
        created_at = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S") + ".78266+00:00"
        records = iter([
            {"status": "reserved", "created_at": created_at},
            {"status": "reserved", "created_at": created_at},
            {"status": "succeeded", "response": {"success": True, "blockVideoUrl": "scene.mp4"}},
        ])
        class Query:
            def __init__(self, table): self.table = table
            def select(self, *_): return self
            def eq(self, *_): return self
            def update(self, values):
                updates.append(values)
                return self
            def execute(self):
                return SimpleNamespace(data=[next(records)] if self.table == "generation_jobs" else [])
        db = SimpleNamespace(
            rpc=lambda *_: SimpleNamespace(execute=lambda: SimpleNamespace(data=[job])),
            table=lambda table: Query(table),
        )
        with patch.dict(sys.modules, {
            "supabase": SimpleNamespace(create_client=lambda *_: db),
            "requests": SimpleNamespace(RequestException=RuntimeError, post=lambda *_: self.fail("do not resubmit")),
        }), patch.object(worker.time, "sleep"):
            # execute_background_job captures its default sleep at import time.
            execute = worker.execute_background_job
            with patch.object(worker, "execute_background_job", side_effect=lambda *args: execute(*args, sleep=lambda _: None)):
                result = worker.run_persisted_background_job({"supabase_url": "https://example.invalid",
                    "service_role_key": "private", "access_token": "actor-token",
                    "job_id": "same-metered-id", "runner_id": "runner"})
        self.assertTrue(result["success"])
        self.assertEqual(updates[-1]["status"], "succeeded")
        self.assertEqual(updates[-1]["result"]["blockVideoUrl"], "scene.mp4")

    def test_persisted_completion_survives_an_expired_original_login(self):
        updates = []
        job = {**self.job("stitch"), "user_id": "actor"}
        class Query:
            def select(self, *_): return self
            def eq(self, *_): return self
            def update(self, values):
                updates.append(values)
                return self
            def execute(self):
                return SimpleNamespace(data=[{"status": "succeeded", "response": {"success": True, "masterVideoUrl": "final.mp4"}}])
        db = SimpleNamespace(
            rpc=lambda *_: SimpleNamespace(execute=lambda: SimpleNamespace(data=[job])),
            table=lambda *_: Query(),
            auth=SimpleNamespace(get_user=lambda *_: self.fail("a completed reservation does not need the old login")),
        )
        with patch.dict(sys.modules, {
            "supabase": SimpleNamespace(create_client=lambda *_: db),
            "requests": SimpleNamespace(RequestException=RuntimeError, post=lambda *_: self.fail("no provider request required")),
        }):
            result = worker.run_persisted_background_job({"supabase_url": "https://example.invalid", "service_role_key": "private",
                "access_token": "expired", "job_id": "same-metered-id", "runner_id": "runner"})
        self.assertTrue(result["success"])
        self.assertEqual(updates[-1]["status"], "succeeded")
        self.assertEqual(updates[-1]["result"]["masterVideoUrl"], "final.mp4")
        self.assertEqual(updates[-1]["payload"], {})
        self.assertNotIn("access_token", updates[-1])

    def test_refunded_job_is_not_automatically_charged_again(self):
        with self.assertRaises(worker.BackgroundJobFailure) as error:
            worker.execute_background_job(self.job(), lambda *_: self.fail("must not retry a charge"),
                lambda: {"status": "refunded", "response": {"error": "Timed out", "code": "generation_timeout_refunded"}}, lambda _: None, lambda: None)
        self.assertEqual(error.exception.result["code"], "generation_timeout_refunded")

    def test_story_creation_defers_all_pictures_until_a_scene_succeeds(self):
        calls = []
        result = worker.execute_background_job(self.job("story"),
            lambda name, body: calls.append((name, body)) or {}, lambda: None, lambda _: None,
            lambda: {"include_story_cards": True, "intro_image_url": None, "outro_image_url": None})
        self.assertEqual(len(calls), 1)
        self.assertEqual(calls[0][1]["action"], "create")
        self.assertTrue(calls[0][1]["deferImages"])
        self.assertTrue(result["success"])

    def test_successful_scene_queues_both_pictures_as_independent_jobs(self):
        calls = []
        result = worker.execute_background_job(self.job(),
            lambda name, body: calls.append((name, body)) or {"success": True},
            lambda: {"status": "succeeded", "response": {"success": True, "blockVideoUrl": "scene.mp4"}},
            lambda _: None, lambda: {"include_story_cards": True})
        self.assertEqual({body["kind"] for _, body in calls}, {"intro", "outro"})
        self.assertTrue(all(name == "background-jobs" for name, _ in calls))
        self.assertEqual(result["blockVideoUrl"], "scene.mp4")

    def test_unchecked_movies_never_queue_pictures_after_success(self):
        calls = []
        worker.execute_background_job(self.job(), lambda *args: calls.append(args),
            lambda: {"status": "succeeded", "response": {"success": True}}, lambda _: None,
            lambda: {"include_story_cards": False})
        self.assertEqual(calls, [])

    def test_existing_picture_is_not_queued_again(self):
        calls = []
        worker.execute_background_job(self.job(), lambda name, body: calls.append(body) or {},
            lambda: {"status": "succeeded", "response": {"success": True}}, lambda _: None,
            lambda: {"include_story_cards": True, "intro_image_url": "intro.jpg"})
        self.assertEqual([body["kind"] for body in calls], ["outro"])

    def test_picture_admission_failure_preserves_successful_scene(self):
        calls = []
        def invoke(name, body):
            calls.append(body["kind"])
            raise worker.BackgroundJobFailure("Image queue unavailable")
        result = worker.execute_background_job(self.job(), invoke,
            lambda: {"status": "succeeded", "response": {"success": True, "blockVideoUrl": "scene.mp4"}},
            lambda _: None, lambda: {"include_story_cards": True})
        self.assertEqual(calls, ["intro", "outro"])
        self.assertEqual(result["blockVideoUrl"], "scene.mp4")


if __name__ == "__main__":
    unittest.main()
