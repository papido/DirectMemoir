"""Narration protocol and media tests without paid API calls or cloud uploads."""
import array
import base64
import contextlib
import io
import json
import math
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import types
import unittest
import wave

sys.modules["modal"] = None
worker = {}
exec(compile(Path("serverless-gpu/ffmpeg_pipeline_worker.py").read_text(), "worker.py", "exec"), worker)
LINE = "A simple letter brings an unexpected moment of joy."


class Socket:
    def __init__(self, events):
        self.events = iter(events)
        self.sent = []
        self.closed = False

    def send(self, data):
        self.sent.append(json.loads(data))

    def recv(self):
        return json.dumps(next(self.events))

    def settimeout(self, value):
        pass

    def close(self):
        self.closed = True


class NarrationProtocol(unittest.TestCase):
    def run_voice(self, events):
        socket = Socket(events)
        def connect(url, **kwargs):
            self.assertIn("model=gpt-realtime-2.1-mini", url)
            self.assertEqual(kwargs["header"], ["Authorization: Bearer test-key"])
            return socket
        with tempfile.TemporaryDirectory() as directory:
            path = os.path.join(directory, "narration.wav")
            duration = worker["generate_scene_narration"]("test-key", LINE, path, connect)
            with wave.open(path) as output:
                self.assertEqual(output.getnchannels(), 1)
                self.assertEqual(output.getframerate(), 24000)
                self.assertEqual(output.readframes(output.getnframes()), b"\x01\x00" * 24000)
            self.assertEqual(duration, 1)
        self.assertTrue(socket.closed)
        return socket

    def test_complete_response_uses_pcm_deltas_and_one_consistent_voice(self):
        events = [
            {"type": "session.created"}, {"type": "session.updated"},
            {"type": "response.output_audio.delta", "delta": base64.b64encode(b"\x01\x00" * 12000).decode()},
            {"type": "response.output_audio.delta", "delta": base64.b64encode(b"\x01\x00" * 12000).decode()},
            {"type": "response.output_audio_transcript.done", "transcript": LINE},
            {"type": "response.done", "response": {"status": "completed"}},
        ]
        socket = self.run_voice(events)
        config = socket.sent[0]["session"]
        self.assertEqual(config["audio"]["output"]["voice"], "cedar")
        self.assertEqual(config["output_modalities"], ["audio"])
        self.assertEqual([event["type"] for event in socket.sent], ["session.update", "conversation.item.create", "response.create"])
        self.assertEqual(socket.sent[1]["item"]["content"][0]["text"], LINE)

    def test_incomplete_empty_or_rewritten_audio_fails_and_closes(self):
        for ending in [
            {"type": "error", "error": {"message": "provider failure"}},
            {"type": "response.done", "response": {"status": "failed"}},
            {"type": "response.done", "response": {"status": "completed"}},
        ]:
            socket = Socket([{"type": "session.updated"}, ending])
            with self.assertRaises(RuntimeError):
                worker["generate_scene_narration"]("key", LINE, "unused.wav", lambda *args, **kwargs: socket)
            self.assertTrue(socket.closed)
        socket = Socket([
            {"type": "session.updated"},
            {"type": "response.output_audio.delta", "delta": "AQABAA=="},
            {"type": "response.output_audio_transcript.done", "transcript": "Unapproved words."},
            {"type": "response.done", "response": {"status": "completed"}},
        ])
        with self.assertRaisesRegex(RuntimeError, "approved script"):
            worker["generate_scene_narration"]("key", LINE, "unused.wav", lambda *args, **kwargs: socket)
        self.assertTrue(socket.closed)


FFMPEG = os.environ.get("DIRECTMEMOIR_TEST_FFMPEG") or shutil.which("ffmpeg")


@unittest.skipUnless(FFMPEG, "Set DIRECTMEMOIR_TEST_FFMPEG for the actual FFmpeg audio test")
class NarrationMedia(unittest.TestCase):
    def test_four_voiceovers_and_partial_stitches_keep_audio_aligned(self):
        real_run = subprocess.run
        original_subprocess = worker["subprocess"]
        original_voice = worker["generate_scene_narration"]
        original_upload = worker["upload_file_to_r2"]
        old_requests = sys.modules.get("requests")
        old_supabase = sys.modules.get("supabase")
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / "source.mp4"
            card = root / "card.jpg"
            def ffmpeg(args, **kwargs):
                return real_run([FFMPEG, "-hide_banner", "-loglevel", "error", *args], check=True, timeout=60, **kwargs)
            ffmpeg(["-f", "lavfi", "-i", "color=c=black:s=160x90:r=25:d=5", "-f", "lavfi", "-i", "sine=frequency=110:duration=5", "-shortest", "-c:v", "libx264", "-c:a", "aac", str(source)])
            ffmpeg(["-f", "lavfi", "-i", "color=c=blue:s=160x90", "-frames:v", "1", str(card)])
            class Download:
                ok = True
                def __init__(self, path): self.path = path
                def __enter__(self): return self
                def __exit__(self, *args): pass
                def raise_for_status(self): pass
                def iter_content(self, **kwargs): yield Path(self.path).read_bytes()
            sys.modules["requests"] = types.SimpleNamespace(get=lambda url, **kwargs: Download(str(source) if url == "https://test.local/music" else url))
            sys.modules["supabase"] = types.SimpleNamespace(create_client=lambda *args: None, Client=object)
            frame_counts = {}
            def run(command, **kwargs):
                if command[0] == "ffprobe":
                    self.assertIn("v:0", command)
                    return types.SimpleNamespace(stdout=json.dumps({"streams": [{"duration": "5.0"}]}))
                kwargs.setdefault("timeout", 60)
                result = real_run([FFMPEG, *command[1:]], **kwargs)
                if Path(command[-1]).name.startswith("norm_"):
                    raw = ffmpeg(["-i", command[-1], "-map", "0:v:0", "-vf", "scale=1:1,format=gray", "-fps_mode", "passthrough", "-f", "rawvideo", "pipe:1"], capture_output=True).stdout
                    frame_counts[Path(command[-1]).name] = len(raw)
                return result
            worker["subprocess"] = types.SimpleNamespace(run=run, DEVNULL=subprocess.DEVNULL)
            counter = [0]
            def upload(path, key, *args):
                counter[0] += 1
                destination = root / f"saved_{counter[0]}.mp4"
                shutil.copyfile(path, destination)
                return str(destination)
            worker["upload_file_to_r2"] = upload
            frequency = [440]
            def voice(key, text, path):
                # The first voiceover intentionally runs longer than the scene.
                seconds = 6.5 if frequency[0] == 440 else 2.5
                with wave.open(path, "wb") as output:
                    output.setnchannels(1); output.setsampwidth(2); output.setframerate(24000)
                    samples = array.array("h", (int(10000 * math.sin(2 * math.pi * frequency[0] * i / 24000)) for i in range(int(seconds * 24000))))
                    output.writeframes(samples.tobytes())
                return seconds
            worker["generate_scene_narration"] = voice
            try:
                clips = []
                with contextlib.redirect_stdout(io.StringIO()):
                    for tone in [440, 660, 880, 1100]:
                        frequency[0] = tone
                        clips.append(worker["mute_scene_video"](str(source), "test-room", "test-url", "test-key", narration_text=LINE, openai_api_key="test-key"))
                        frames = ffmpeg(["-i", clips[-1], "-map", "0:v:0", "-vf", "scale=1:1,format=gray", "-fps_mode", "passthrough", "-f", "rawvideo", "pipe:1"], capture_output=True).stdout
                        self.assertEqual(len(frames), 125, "Narration preparation must keep every original frame")
                    for selected in [clips, [clips[3]]]:
                        stitched = worker["stitch_master_film"](
                            selected, "", "test-room", "test-url", "test-key", project_type="friend_scene",
                            intro_image_url=str(card), outro_image_url=str(card),
                            intro_card_jpeg_base64=base64.b64encode(card.read_bytes()).decode(),
                            outro_card_jpeg_base64=base64.b64encode(card.read_bytes()).decode(),
                            scene_audio_flags=[True] * len(selected),
                        )
                        result = ffmpeg(["-i", stitched, "-map", "0:a:0", "-f", "f32le", "-ac", "1", "-ar", "24000", "pipe:1"], capture_output=True)
                        samples = array.array("f", result.stdout)
                        expected_duration = 4 + 3.5 * len(selected)
                        self.assertAlmostEqual(len(samples) / 24000, expected_duration, delta=0.4)
                        frames = ffmpeg(["-i", stitched, "-map", "0:v:0", "-vf", "scale=1:1,format=gray", "-fps_mode", "passthrough", "-f", "rawvideo", "pipe:1"], capture_output=True).stdout
                        self.assertAlmostEqual(len(frames) / 25, expected_duration, delta=0.12, msg=f"Trim each scene head while keeping the complete remainder; normalized counts: {frame_counts}")
                        self.assertLess(max(abs(x) for x in samples[24000:36000]), 0.001, "Intro must be silent")
                        expected_tones = [440, 660, 880, 1100] if len(selected) == 4 else [1100]
                        for index, tone in enumerate(expected_tones):
                            start = int((2 + index * 3.5 + 0.1) * 24000)
                            window = samples[start:start + 2400]
                            def tone_energy(hz):
                                return math.hypot(
                                    sum(value * math.cos(2 * math.pi * hz * i / 24000) for i, value in enumerate(window)),
                                    sum(value * math.sin(2 * math.pi * hz * i / 24000) for i, value in enumerate(window)),
                                )
                            energy = tone_energy(tone)
                            source_energy = tone_energy(110)
                            self.assertGreater(energy, 5, f"Scene {index + 1} voiceover must be audible at its scene position")
                            self.assertGreater(energy, source_energy * 5, "Provider audio must not survive")
                        tail = samples[int((expected_duration - 1) * 24000):int((expected_duration - 0.5) * 24000)]
                        self.assertLess(max(abs(x) for x in tail), 0.001, "Outro must be silent")
                    legacy_mix = worker["stitch_master_film"](
                        [str(source), clips[3]], "", "test-room", "test-url", "test-key",
                        scene_audio_flags=[False, True],
                    )
                    samples = array.array("f", ffmpeg(["-i", legacy_mix, "-map", "0:a:0", "-f", "f32le", "-ac", "1", "-ar", "24000", "pipe:1"], capture_output=True).stdout)
                    self.assertLess(max(abs(x) for x in samples[24000:36000]), 0.001, "Mute unmarked legacy provider audio")
                    self.assertGreater(max(abs(x) for x in samples[int(3.6 * 24000):int(4.0 * 24000)]), 0.05, "Preserve the following narrated scene")
                    music_mix = worker["stitch_master_film"](
                        [clips[0]], "https://test.local/music", "test-room", "test-url", "test-key",
                        scene_audio_flags=[True],
                    )
                    samples = array.array("f", ffmpeg(["-i", music_mix, "-map", "0:a:0", "-f", "f32le", "-ac", "1", "-ar", "24000", "pipe:1"], capture_output=True).stdout)
                    window = samples[int(0.1 * 24000):int(0.2 * 24000)]
                    self.assertGreater(tone_energy(440), tone_energy(110) * 3, "Keep narration above the separately selected music")
                    self.assertGreater(tone_energy(110), 0.2, "Mix the separately selected music underneath narration")
            finally:
                worker["subprocess"] = original_subprocess
                worker["generate_scene_narration"] = original_voice
                worker["upload_file_to_r2"] = original_upload
                for name, previous in [("requests", old_requests), ("supabase", old_supabase)]:
                    if previous is None: sys.modules.pop(name, None)
                    else: sys.modules[name] = previous


if __name__ == "__main__":
    unittest.main()
