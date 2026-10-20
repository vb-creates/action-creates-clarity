"""Disposable, synthetic POSTS-only browser acceptance server; no .env or providers.

Run from this worktree: python -B tools/preview_posts.py
Ctrl+C removes its temporary database. Do not use this to open real journals.
"""

import argparse
import re
import tempfile
import threading
import time
from http.server import ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

from test_offline import configure_offline

configure_offline()

from src.db import Database
from src.server import make_handler


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    probes = parser.add_mutually_exclusive_group()
    probes.add_argument("--review-races", action="store_true", help="Synthetic only: delay editor operations three seconds and fail the first duplicate/reopen")
    probes.add_argument("--review-navigation", action="store_true", help="Synthetic only: delay/fail duplicate destination refresh and draft fetches")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="acc-posts-synthetic-") as folder:
        db = Database(Path(folder) / "synthetic.sqlite3")
        db.create_session({
            "id": "synthetic-writing", "date": "2026-10-20", "title": "Synthetic prototype feedback",
            "raw_brain_dump": "I shipped a tiny prototype today.\nOne tester found the save button confusing.\nTomorrow I will simplify the editor.",
            "networking_input": "",
        })
        with db.connect() as con:
            con.execute("UPDATE daily_sessions SET mode='ai' WHERE id='synthetic-writing'")
            con.execute(
                "INSERT INTO content_candidates(id,session_id,text,rationale,source_quote,generation_mode) VALUES(?,?,?,?,?,?)",
                ("synthetic-candidate", "synthetic-writing", "A tiny prototype taught me something: my save button needs work.", "Synthetic AI candidate fixture. No provider call.", "One tester found the save button confusing.", "ai"),
            )
            con.execute(
                "INSERT INTO content_candidates(id,session_id,text,rationale,source_quote,generation_mode) VALUES(?,?,?,?,?,?)",
                ("synthetic-recovery", "synthetic-writing", "One tester found the save button confusing.", "Local length-safe fallback: synthetic local recovery inside an AI-mode session. No provider call.", "One tester found the save button confusing.", "local_recovery"),
            )

        operation_counts = {}
        operation_lock = threading.Lock()
        navigation_copies = set()

        class PreviewHandler(make_handler(db)):
            def respond(self, status, payload, content_type="application/json; charset=utf-8"):
                if args.review_navigation and status == 201 and isinstance(payload, dict) and payload.get("duplicated_from"):
                    with operation_lock:
                        navigation_copies.add(payload["id"])
                return super().respond(status, payload, content_type)

            def navigation_response_probe(self, path):
                if not args.review_navigation:
                    return False
                draft_id = path.rsplit("/", 1)[-1]
                with operation_lock:
                    kind = "refresh" if path == "/api/sessions" and navigation_copies else "draft" if path.startswith("/api/writing/") and draft_id in navigation_copies else None
                    if kind is None:
                        return False
                    key = ("navigation", kind)
                    count = operation_counts.get(key, 0) + 1
                    operation_counts[key] = count
                time.sleep(3)
                if count == 1:
                    self.respond(503, {"error": f"Synthetic navigation {kind} failure. Original editor retained."})
                    return True
                return False

            def editor_response_probe(self, kind, key):
                if not args.review_races:
                    return False
                with operation_lock:
                    count = operation_counts.get((kind, key), 0) + 1
                    operation_counts[kind, key] = count
                # The first GET opens the editor; its next GET reproduces a failed Reopen.
                if kind == "reopen" and count == 1:
                    return False
                time.sleep(3)
                if (kind == "duplicate" and count == 1) or (kind == "reopen" and count == 2):
                    self.respond(503, {"error": f"Synthetic delayed {kind} failure. Your text is unchanged."})
                    return True
                return False

            def do_GET(self):
                path = urlparse(self.path).path
                if self.safe_origin() and self.navigation_response_probe(path):
                    return
                match = re.fullmatch(r"/api/writing/([A-Za-z0-9_-]+)", path)
                if match and self.safe_origin() and self.editor_response_probe("reopen", match[1]):
                    return
                return super().do_GET()

            def mutate(self):
                path = urlparse(self.path).path
                if not (path.startswith("/api/writing/") or re.fullmatch(r"/api/sessions/[^/]+/writing", path) or path.startswith("/api/posts/")):
                    return self.respond(403, {"error": "This disposable preview permits POSTS changes only."})
                match = re.fullmatch(r"/api/writing/([A-Za-z0-9_-]+)/duplicate", path)
                if match and self.safe_origin() and self.command == "POST" and self.editor_response_probe("duplicate", match[1]):
                    return
                return super().mutate()

        server = ThreadingHTTPServer(("127.0.0.1", 0), PreviewHandler)
        print(f"Synthetic POSTS preview: http://127.0.0.1:{server.server_address[1]}/#posts/session/synthetic-writing", flush=True)
        if args.review_races:
            print("Synthetic race probes enabled: three-second delays; first duplicate/reopen fail, later attempts succeed.", flush=True)
        if args.review_navigation:
            print("Synthetic navigation probes enabled: after duplicate POST, three-second refresh/draft delays; first fetch of each kind fails, retries reuse the copy.", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            server.server_close()


if __name__ == "__main__":
    main()
