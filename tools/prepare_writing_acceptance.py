"""Offline preparation for one founder-selected writing acceptance source. No live mode."""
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
from tools.preview_short_posts import denied

SOURCE_HTML = b"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Writing acceptance - local preparation</title><link rel="stylesheet" href="/styles.css">
<script defer src="/acceptance-source.js"></script></head><body><main id="main">
<div class="intro"><h1>Prepare your writing source</h1>
<p>This separate disposable environment starts with no copied records. Enter only the authentic experience you choose to evaluate.</p>
<p>Saving stays on this computer. AI calls, daily processing, conversations and connected ingestion are disabled.
External transmission will require separate approval and the writing workspace's selected-source permission.</p></div>
<form id="source-entry" class="writing-card">
<label for="source-title">Source title</label><input id="source-title" required maxlength="120" value="My writing acceptance source">
<label for="source-text">Your authentic Brain Dump</label>
<textarea id="source-text" class="brain-dump" required maxlength="12000" placeholder="Write in your own words. No need to force three ideas."></textarea>
<button type="submit" class="primary-button">Save locally and select writing material</button>
<p id="source-error" role="alert"></p></form>
<p><a href="/#posts">Open Your Writing Voice / previously saved sources</a></p>
<p>Preparation only: generation is disabled. No mock posts are seeded or presented as AI writing.</p>
</main></body></html>"""

SOURCE_JS = b"""const form = document.querySelector("#source-entry");
const id = crypto.randomUUID();
let saving = false;
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (saving) return;
  saving = true;
  const controls = [...form.querySelectorAll("input,textarea,button")];
  controls.forEach((control) => { control.disabled = true; });
  document.querySelector("#source-error").textContent = "";
  try {
    const now = new Date();
    const date = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, "0"), String(now.getDate()).padStart(2, "0")].join("-");
    const response = await fetch("/api/sessions", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, date, title: document.querySelector("#source-title").value,
        raw_brain_dump: document.querySelector("#source-text").value, networking_input: "" }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error("Local save could not be confirmed. Your typed words remain here. Check previously saved sources before retrying.");
    location.assign("/#posts/session/" + encodeURIComponent(result.id));
    // Keep fields protected through destination navigation; never discard late edits.
  } catch (error) {
    document.querySelector("#source-error").textContent = error.message;
    controls.forEach((control) => { control.disabled = false; });
    saving = false;
  }
});
"""


def prepare_store(session=None):
    if session is not None and not re.fullmatch(r"[0-9a-f]{32}", session):
        raise ValueError("Invalid preparation session.")
    identity = session or uuid.uuid4().hex
    folder = ROOT / ".test-tmp" / ("writing-acceptance-" + identity)
    for path in (folder.parent, folder):
        if path.is_symlink() or path.is_junction() or path.resolve() != path.absolute():
            raise ValueError("Refusing redirected disposable storage.")
    marker, database = folder / "preview.json", folder / "preview.sqlite3"
    expected = {"kind": "writing-acceptance-offline", "session": identity}
    if session:
        if not marker.is_file() or marker.is_symlink() or not database.is_file():
            raise ValueError("Existing marked data required; no reset is permitted.")
        if json.loads(marker.read_text(encoding="utf8")) != expected:
            raise ValueError("Preparation marker does not match.")
    else:
        folder.mkdir(parents=True, exist_ok=False)
        marker.write_text(json.dumps(expected), encoding="utf8")
    if database.is_symlink() or database.is_junction():
        raise ValueError("Refusing redirected database.")
    return identity, database


def make_preparation_handler(db):
    from src import server

    base = server.make_handler(db)

    class Handler(base):
        def do_GET(self):
            path = urlparse(self.path).path
            if path == "/writing-source":
                return self.respond(200, SOURCE_HTML, "text/html; charset=utf-8")
            if path == "/acceptance-source.js":
                return self.respond(200, SOURCE_JS, "text/javascript; charset=utf-8")
            if path.startswith(("/api/build/", "/api/conversations/")) or path == "/api/sample":
                return self.respond(403, {"error": "Connected sources and conversations are disabled."})
            return super().do_GET()

        def mutate(self):
            path = urlparse(self.path).path
            allowed = (
                self.command == "POST" and path == "/api/sessions"
                or self.command == "POST" and re.fullmatch(r"/api/sessions/[A-Za-z0-9_-]{1,80}/writing", path)
                or self.command == "PATCH" and re.fullmatch(r"/api/writing/[A-Za-z0-9_-]{1,80}", path)
                or self.command == "POST" and re.fullmatch(r"/api/writing/[A-Za-z0-9_-]{1,80}/duplicate", path)
            )
            if not allowed:
                return self.respond(403, {"error": "Preparation only: generation, daily processing and ingestion are disabled."})
            return super().mutate()

    return Handler


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--session", help="Resume marked existing data without resetting it.")
    parser.add_argument("--port", type=int, default=0)
    args = parser.parse_args()
    session, database = prepare_store(args.session)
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
        with db.connect() as con:
            assert con.execute("PRAGMA user_version").fetchone()[0] == 9
            assert con.execute("SELECT COUNT(*) FROM connected_sources").fetchone()[0] == 0
            assert con.execute("SELECT COUNT(*) FROM connected_local_codex_sources").fetchone()[0] == 0
        local = ThreadingHTTPServer(("127.0.0.1", args.port), make_preparation_handler(db))
        print(f"OFFLINE PREPARATION: http://127.0.0.1:{local.server_address[1]}/writing-source", flush=True)
        print(f"Session: {session}; same database resumes with --session {session}", flush=True)
        print("No copied sources, no seeded posts, no credentials loaded, no external calls permitted.", flush=True)
        try:
            local.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            local.server_close()


if __name__ == "__main__":
    main()
