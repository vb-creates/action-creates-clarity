"""Dependency-free syntax checks. Node is optional and only used for JavaScript."""

import ast
import json
import shutil
import subprocess
from pathlib import Path

root = Path(__file__).resolve().parent.parent
python_files = [root / "run.py"] + [p for folder in ("src", "tests", "tools") for p in (root / folder).rglob("*.py")]
for path in python_files:
    ast.parse(path.read_text(encoding="utf-8-sig"), filename=str(path))
for path in (root / "data-samples").glob("*.json"):
    json.loads(path.read_text(encoding="utf-8-sig"))
node = shutil.which("node")
if node:
    subprocess.run([node, "--check", str(root / "src/static/app.js")], check=True)
    subprocess.run([node, "--check", str(root / "src/static/voice-selection.js")], check=True)
    subprocess.run([node, "--check", str(root / "src/static/conversation-scroll.js")], check=True)
    subprocess.run([node, "--check", str(root / "src/static/learn-refresh.js")], check=True)
    subprocess.run([node, "--check", str(root / "src/static/build-git.js")], check=True)
    subprocess.run([node, "--check", str(root / "src/static/build-codex.js")], check=True)
    subprocess.run([node, "--check", str(root / "src/static/posts.js")], check=True)
    subprocess.run([node, "--test", str(root / "tests/test_voice_selection.js")], check=True)
    subprocess.run([node, "--test", str(root / "tests/test_conversation_scroll.js")], check=True)
    subprocess.run([node, "--test", str(root / "tests/test_learn_refresh.js")], check=True)
    subprocess.run([node, "--test", str(root / "tests/test_build_git.js")], check=True)
    subprocess.run([node, "--test", str(root / "tests/test_build_codex.js")], check=True)
    subprocess.run([node, "--test", str(root / "tests/test_posts.js")], check=True)
    print("Python, sample JSON, and JavaScript syntax checks passed.")
else:
    print("Python and sample JSON syntax checks passed. JavaScript check skipped: Node.js is not installed.")
