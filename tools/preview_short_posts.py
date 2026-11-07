"""Local mock-only Phase 1 preview. Cannot enable providers or connected ingestion."""
import argparse
import json
import os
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

SYNTHETIC = ("I spent an hour sketching before I knew what I wanted to build.\n"
             "One tester missed the save button, so I moved it beside the editor.\n"
             "I stopped refreshing the numbers and went for a walk.")


def mock_posts(source, guidance):
    from src.processing import x_length
    lines = [line.strip() for line in re.split(r"\n+|(?<=[.!?])\s+", source["quote"]) if line.strip()]
    selected = list(dict.fromkeys(line for line in lines if x_length(line) <= 280))[:5]
    if len(selected) < 3:
        return {"outcome": "insufficient", "explanation": "This mock needs at least three distinct, short source sentences. It does not invent or rewrite material.", "posts": []}
    return {"outcome": "ready", "explanation": "", "posts": [
        {"text": line, "source_quote": line, "angle": f"Scripted source excerpt {i+1}"}
        for i, line in enumerate(selected)
    ]}


def denied(*args, **kwargs):
    raise RuntimeError("External providers and connected ingestion are disabled in this mock preview.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--session")
    parser.add_argument("--port", type=int, default=0)
    args = parser.parse_args()
    if args.session is not None and not re.fullmatch(r"[0-9a-f]{32}", args.session):
        raise SystemExit("Invalid preview session.")
    session = args.session or uuid.uuid4().hex
    folder = ROOT / ".test-tmp" / ("short-posts-preview-" + session)
    for path in (folder.parent, folder):
        if path.is_symlink() or path.is_junction() or path.resolve() != path.absolute():
            raise SystemExit("Refusing redirected disposable storage.")
    marker = folder / "preview.json"
    database = folder / "preview.sqlite3"
    identity = {"kind": "short-posts-mock-only", "session": session}
    if args.session:
        if not marker.is_file() or marker.is_symlink() or json.loads(marker.read_text(encoding="utf8")) != identity or not database.is_file():
            raise SystemExit("Existing marked preview data is required; no reset is permitted.")
    else:
        folder.mkdir(parents=True, exist_ok=False)
        marker.write_text(json.dumps(identity), encoding="utf8")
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
            db.create_session({"id": "short-posts-demo", "date": "2026-10-21", "title": "Synthetic mock-only writing source", "raw_brain_dump": SYNTHETIC, "networking_input": ""})
        with db.connect() as con:
            assert con.execute("PRAGMA user_version").fetchone()[0] == 9
            assert con.execute("SELECT COUNT(*) FROM connected_sources").fetchone()[0] == 0
            assert con.execute("SELECT COUNT(*) FROM connected_local_codex_sources").fetchone()[0] == 0
        base = server.make_handler(db, writing_generation.WritingGeneration(db, mock_provider=mock_posts))

        class Handler(base):
            def do_GET(self):
                path = urlparse(self.path).path
                if path.startswith("/api/build/") or path.startswith("/api/conversations/") or path == "/api/sample":
                    return self.respond(403, {"error": "Connected sources and conversations are disabled in this mock preview."})
                return super().do_GET()

            def mutate(self):
                path = urlparse(self.path).path
                allowed = (
                    self.command == "POST" and path in ("/api/sessions", "/api/writing-generation")
                    or self.command == "POST" and re.fullmatch(r"/api/sessions/[A-Za-z0-9_-]{1,80}/writing", path)
                    or self.command == "PATCH" and re.fullmatch(r"/api/writing/[A-Za-z0-9_-]{1,80}", path)
                    or self.command == "POST" and re.fullmatch(r"/api/writing/[A-Za-z0-9_-]{1,80}/duplicate", path)
                )
                if not allowed:
                    return self.respond(403, {"error": "Only local source saving, mock short-post generation and durable writing are enabled."})
                return super().mutate()
        local = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
        print(f"MOCK ONLY — not AI writing: http://127.0.0.1:{local.server_address[1]}/#posts/session/short-posts-demo", flush=True)
        print(f"Disposable session: {session}; PID: {os.getpid()}", flush=True)
        print("External network/providers and startup/project-open ingestion disabled. Database retained; restart with --session.", flush=True)
        try:
            local.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            local.server_close()


if __name__ == "__main__":
    main()
