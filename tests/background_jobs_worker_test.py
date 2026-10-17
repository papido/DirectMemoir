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

    def test_completed_generation_is_recovered_without_starting_another_render(self):
        result = worker.execute_background_job(self.job("stitch"), lambda *_: self.fail("must not resubmit"),
            lambda: {"status": "succeeded", "response": {"masterVideoUrl": "final.mp4"}}, lambda _: None, lambda: None)
        self.assertEqual(result["masterVideoUrl"], "final.mp4")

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

    def test_story_plan_is_saved_before_both_independent_images(self):
        calls = []
        def invoke(name, body):
            calls.append(body)
            if len(calls) == 1:
                self.assertEqual(body["action"], "create")
                self.assertTrue(body["deferImages"])
            return {}
        result = worker.execute_background_job(self.job("story"), invoke, lambda: None, lambda _: None,
            lambda: {"intro_image_url": "intro.jpg", "outro_image_url": "outro.jpg"})
        self.assertEqual({call["action"] for call in calls[1:]}, {"retry_intro", "retry_outro"})
        self.assertEqual(result["story"]["outro_image_url"], "outro.jpg")

    def test_one_failed_picture_does_not_prevent_the_other_from_finishing(self):
        calls = []
        def invoke(name, body):
            calls.append(body["action"])
            if body["action"] == "retry_intro":
                raise worker.BackgroundJobFailure("Image provider unavailable")
            return {}
        with self.assertRaisesRegex(worker.BackgroundJobFailure, "story is saved"):
            worker.execute_background_job(self.job("story"), invoke, lambda: None, lambda _: None, lambda: None)
        self.assertIn("retry_outro", calls)


if __name__ == "__main__":
    unittest.main()
