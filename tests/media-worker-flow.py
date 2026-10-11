"""Exercise stitch ordering and duration commands without paid or cloud services."""
import contextlib
import io
import sys
import types
from pathlib import Path

sys.modules["modal"] = None


class Download:
    ok = True

    def __enter__(self):
        return self

    def __exit__(self, *args):
        pass

    def raise_for_status(self):
        pass

    def iter_content(self, **kwargs):
        yield b"test-media"


sys.modules["requests"] = types.SimpleNamespace(get=lambda *args, **kwargs: Download())
sys.modules["supabase"] = types.SimpleNamespace(create_client=lambda *args: None, Client=object)
worker = {}
exec(compile(Path("serverless-gpu/ffmpeg_pipeline_worker.py").read_text(), "worker.py", "exec"), worker)
commands = []
playlist = []


def record_command(command, **kwargs):
    commands.append(command)
    if "concat" in command:
        playlist.extend(Path(command[command.index("-i") + 1]).read_text().splitlines())


worker["subprocess"] = types.SimpleNamespace(run=record_command, DEVNULL=None)
worker["upload_file_to_r2"] = lambda *args: "https://media.example/master.mp4"
with contextlib.redirect_stdout(io.StringIO()):
    result = worker["stitch_master_film"](
        [f"https://media.example/scene_{index}.mp4" for index in range(1, 5)],
        "", "test-room", "test-url", "test-key", project_type="friend_scene",
        intro_image_url="https://media.example/intro.png",
        outro_image_url="https://media.example/outro.png",
        title_text="A Weekend Together", epilogue_text="Friendship makes every moment count.",
    )
assert result == "https://media.example/master.mp4"
scenes = [command for command in commands if Path(command[-1]).name.startswith("norm_")]
assert len(scenes) == 4
assert all("-t" not in command and "-to" not in command for command in scenes)
assert all("-ss" not in command for command in scenes)
cards = [command for command in commands if "-loop" in command]
assert len(cards) == 2
assert all(command[command.index("-t") + 1] == "2" for command in cards)
assert "drawtext=" not in cards[0][cards[0].index("-vf") + 1], "Keep the intro card free of app-added title text"
assert "drawtext=" in cards[1][cards[1].index("-vf") + 1], "Keep the lesson text on the outro card"
assert len(playlist) == 6
assert "intro.mp4" in playlist[0] and "outro.mp4" in playlist[-1]
assert all(f"norm_{index}.mp4" in playlist[index + 1] for index in range(4))
concat = commands[-1]
assert "-t" not in concat
assert concat.count("-i") == 1, "Keep generated dialogue audio rather than adding a soundtrack"
