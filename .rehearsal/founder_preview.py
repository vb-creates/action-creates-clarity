"""Founder writing acceptance launcher: disposable data, committed app, no providers.
Restart only the session ID printed by this launcher. Never accepts a database path.
"""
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

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from tools.rehearsal_runtime import offline_runtime

COMMIT = "f066bbc8961a936ebc728a3068374937ad1fe1b8"
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--session", help="Only a founder-test session ID printed by this launcher")
parser.add_argument("--port", type=int, default=0)
args = parser.parse_args()
if args.session is not None and not re.fullmatch(r"[0-9a-f]{32}", args.session):
    raise SystemExit("Refusing an invalid founder-test session ID.")
session = args.session or uuid.uuid4().hex
temporary_root = ROOT / ".test-tmp"
folder = temporary_root / ("founder-acceptance-" + session)
for path in (temporary_root, folder):
    if path.is_symlink() or path.is_junction() or path.resolve() != path.absolute():
        raise SystemExit("Refusing redirected founder-test storage.")
marker = folder / "founder-test.json"
database = folder / "founder.sqlite3"
identity = {"kind": "disposable-founder-writing", "session": session, "commit": COMMIT}
if args.session is None:
    folder.mkdir(parents=True, exist_ok=False)
    marker.write_text(json.dumps(identity) + "\n", encoding="utf8")
else:
    if not folder.is_dir() or not marker.is_file() or marker.is_symlink() or marker.is_junction():
        raise SystemExit("Refusing an unmarked founder-test session.")
    if json.loads(marker.read_text(encoding="utf8")) != identity:
        raise SystemExit("Founder-test marker mismatch.")
    if not database.is_file():
        raise SystemExit("The marked founder-test database is missing.")
if database.is_symlink() or database.is_junction() or database.resolve() != database.absolute():
    raise SystemExit("Refusing a redirected founder-test database.")


def denied(*args, **kwargs):
    raise RuntimeError("Providers, connected sources and journal ingestion are disabled for this acceptance test.")


with offline_runtime(), ExitStack() as guards:
    from src import processing, server
    from src.codex_activity_adapter import LocalCodexMetadataAdapter
    from src.db import Database

    for name in ("call_openai", "call_conversation_response", "call_learn_web", "open_conversation_request"):
        if hasattr(processing, name):
            guards.enter_context(patch.object(processing, name, denied))
    guards.enter_context(patch.object(server, "ingest_project_codex", denied))
    guards.enter_context(patch.object(LocalCodexMetadataAdapter, "discover", denied))
    # Server startup/project-open catch-up is already disabled by offline_runtime.
    db = Database(database)
    with db.connect() as con:
        version = con.execute("PRAGMA user_version").fetchone()[0]
        source_count = con.execute("SELECT COUNT(*) FROM connected_sources").fetchone()[0]
        journal_count = con.execute("SELECT COUNT(*) FROM connected_local_codex_sources").fetchone()[0]
        if version != 9 or source_count or journal_count:
            raise SystemExit("Refusing an unexpected schema or connected-source configuration.")
        if args.session is None:
            if con.execute("SELECT COUNT(*) FROM daily_sessions").fetchone()[0] or con.execute("SELECT COUNT(*) FROM writing_drafts").fetchone()[0]:
                raise SystemExit("A new founder test must start empty.")

    class FounderHandler(server.make_handler(db)):
        def do_GET(self):
            path = urlparse(self.path).path
            if path.startswith("/api/build/") or path.startswith("/api/conversations/") or path == "/api/sample":
                return self.respond(403, {"error": "Connected sources, conversations and samples are disabled in this founder writing test."})
            return super().do_GET()

        def mutate(self):
            path = urlparse(self.path).path
            if re.fullmatch(r"/api/sessions/[A-Za-z0-9_-]{1,80}/process", path):
                return self.respond(403, {"error": "Your source is saved locally. Processing is disabled for this test. Choose Write / reopen saved drafts."})
            allowed = (
                self.command == "POST" and path == "/api/sessions"
                or self.command == "POST" and re.fullmatch(r"/api/sessions/[A-Za-z0-9_-]{1,80}/writing", path)
                or self.command == "PATCH" and re.fullmatch(r"/api/writing/[A-Za-z0-9_-]{1,80}", path)
                or self.command == "POST" and re.fullmatch(r"/api/writing/[A-Za-z0-9_-]{1,80}/duplicate", path)
            )
            if not allowed:
                return self.respond(403, {"error": "Only explicitly entered session material and writing drafts can be saved in this acceptance test."})
            return super().mutate()

    local = ThreadingHTTPServer(("127.0.0.1", args.port), FounderHandler)
    print("Founder writing preview: http://127.0.0.1:" + str(local.server_address[1]) + "/#today", flush=True)
    print("Disposable founder session: " + session, flush=True)
    print("Schema 9; no connected sources; startup/project-open ingestion and providers disabled.", flush=True)
    print("The marked disposable database is retained for the requested restart verification.", flush=True)
    try:
        local.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        local.server_close()
