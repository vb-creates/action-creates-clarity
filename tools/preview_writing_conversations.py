"""Product-native saved-conversation preview. Synthetic fixtures, no external providers."""
import argparse
import json
import re
import sys
import uuid
from contextlib import ExitStack
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from tools.rehearsal_runtime import offline_runtime
from tools.preview_short_posts import denied, mock_posts


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--session")
    parser.add_argument("--port", type=int, default=0)
    args = parser.parse_args()
    if args.session is not None and not re.fullmatch(r"[0-9a-f]{32}", args.session):
        raise SystemExit("Invalid disposable preview session.")
    identity = args.session or uuid.uuid4().hex
    folder = ROOT / ".test-tmp" / ("conversation-posts-preview-" + identity)
    for path in (folder.parent, folder):
        if path.is_symlink() or path.is_junction() or path.resolve() != path.absolute():
            raise SystemExit("Refusing redirected storage.")
    marker, database = folder / "preview.json", folder / "preview.sqlite3"
    expected = {"kind": "conversation-posts-synthetic-offline", "session": identity}
    if args.session:
        if not marker.is_file() or marker.is_symlink() or not database.is_file() or json.loads(marker.read_text()) != expected:
            raise SystemExit("Existing marked data required; no reset.")
    else:
        folder.mkdir(parents=True, exist_ok=False)
        marker.write_text(json.dumps(expected), encoding="utf8")
    if database.is_symlink() or database.is_junction():
        raise SystemExit("Refusing redirected database.")
    with offline_runtime(), ExitStack() as guards:
        from src import processing, server, writing_generation
        from src.db import Database
        from src.codex_activity_adapter import LocalCodexMetadataAdapter
        for name in ("call_openai", "call_conversation_response", "call_learn_web", "open_conversation_request"):
            guards.enter_context(patch.object(processing, name, denied))
        guards.enter_context(patch.object(writing_generation, "call_writing_provider", denied))
        guards.enter_context(patch.object(server, "ingest_project_codex", denied))
        guards.enter_context(patch.object(LocalCodexMetadataAdapter, "discover", denied))
        db = Database(database)
        if not args.session:
            db.create_conversation({"id": "synthetic-saved-brain-dump", "title": "Synthetic Brain Dump - sketching and one usability change", "date": "2026-10-22"})
            with db.connect() as con:
                # Same minimal V2 source contract; no conversational engine is substituted.
                con.execute("CREATE TABLE brain_dump_threads(conversation_id TEXT PRIMARY KEY REFERENCES conversation_sessions(id),version INTEGER NOT NULL DEFAULT 2,paused_at TEXT)")
                con.execute("INSERT INTO brain_dump_threads(conversation_id) VALUES('synthetic-saved-brain-dump')")
                for seq, role, text, method in (
                    (1, "user", "I kept sketching before I knew what to build. It felt useful, but I was still guessing.", "voice"),
                    (2, "assistant", "Which part of the sketch helped you notice that?", "system"),
                    (3, "user", "One tester missed my save button. I moved it beside the editor. I have not tested that change yet.", "text"),
                    (4, "user", "Maybe I should try smaller sketches next time? I am still figuring it out.", "text"),
                ):
                    con.execute("INSERT INTO conversation_turns(id,conversation_id,sequence,speaker,text,input_method,created_at) VALUES(?,?,?,?,?,?,?)",
                                ("synthetic-message-" + str(seq), "synthetic-saved-brain-dump", seq, role, text, method, "2026-10-22T08:00:00+00:00"))
        from src.writing_long import LongPosts, scripted
        base = server.make_handler(db, writing_generation.WritingGeneration(db, mock_provider=mock_posts), LongPosts(db, mock_provider=scripted))

        class Handler(base):
            def do_GET(self):
                path = urlparse(self.path).path
                if path.startswith("/api/build/") or path == "/api/sample":
                    return self.respond(403, {"error": "Connected sources are disabled in this synthetic preview."})
                return super().do_GET()

            def mutate(self):
                path = urlparse(self.path).path
                allowed = (
                    self.command == "POST" and (path in ("/api/posts/voice-preferences", "/api/writing-generation", "/api/long-posts") or re.fullmatch(r"/api/posts/brain-dumps/[A-Za-z0-9_-]{1,80}/(?:permission|prepare-writing|long-posts/prepare)", path))
                    or self.command == "PATCH" and re.fullmatch(r"/api/writing/[A-Za-z0-9_-]{1,80}", path)
                    or self.command == "POST" and re.fullmatch(r"/api/writing/[A-Za-z0-9_-]{1,80}/duplicate", path)
                )
                if not allowed:
                    return self.respond(403, {"error": "Synthetic writing integration only. External providers and ingestion are disabled."})
                return super().mutate()

        with db.connect() as con:
            assert con.execute("PRAGMA user_version").fetchone()[0] == 9
            for table in ("connected_sources", "connected_local_codex_sources"):
                assert con.execute("SELECT COUNT(*) FROM " + table).fetchone()[0] == 0
        local = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
        print(f"SYNTHETIC PRODUCT PREVIEW: http://127.0.0.1:{local.server_address[1]}/#posts", flush=True)
        print(f"Resume with --session {identity}. No founder data copied; no AI or ingestion permitted.", flush=True)
        try:
            local.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            local.server_close()


if __name__ == "__main__":
    main()
