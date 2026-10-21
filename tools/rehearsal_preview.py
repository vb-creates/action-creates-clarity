"""Disposable combined ACC browser preview; no providers or real ingestion."""
import sys
import tempfile
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from tools.rehearsal_runtime import offline_runtime

with offline_runtime():
    from src import server
    from src.db import Database
    from src.posts import WritingStore
    from src.codex_activity_adapter import LocalCodexMetadataAdapter
    with tempfile.TemporaryDirectory(prefix="browser-rehearsal-") as folder:
        db = Database(Path(folder) / "synthetic.sqlite3")
        source = "I shipped a synthetic prototype. A tester found the save button confusing."
        db.create_session({"id": "rehearsal-session", "date": "2026-10-20", "title": "Synthetic writing rehearsal", "raw_brain_dump": source, "networking_input": ""})
        with db.connect() as con:
            con.execute("UPDATE daily_sessions SET mode='ai' WHERE id='rehearsal-session'")
            con.execute("INSERT INTO content_candidates(id,session_id,text,rationale,source_quote,generation_mode) VALUES(?,?,?,?,?,?)",
                        ("rehearsal-fallback", "rehearsal-session", source, "Local length-safe fallback: synthetic recovery in an AI-mode session.", source, "local_recovery"))
        discussion = db.get_or_create_build_exploration("2026-10-20")
        db.start_conversation_turn(discussion["id"], "I want to build a synthetic prototype.", "text")
        db.save_conversation_assistant_turn(discussion["id"], "What small prototype should we test?")
        project = db.create_build_project_from_exploration(discussion["id"], "Synthetic BUILD rehearsal", "Offline fixture only.")
        base = server.make_handler(db)

        class Handler(base):
            def mutate(self):
                if (self.path.startswith("/api/build/") and self.path != "/api/build/explorations") or self.path.startswith("/api/conversations/") or self.path.endswith("/process"):
                    return self.respond(403, {"error": "Rehearsal permits writing changes only; connected authorization and ingestion disabled."})
                return super().mutate()

        def denied(*args, **kwargs):
            raise RuntimeError("Real ingestion and provider access disabled in rehearsal")
        with patch.object(LocalCodexMetadataAdapter, "discover", denied), patch.object(server, "ingest_project_codex", denied), patch("src.processing.call_openai", denied), patch("src.processing.call_conversation_response", denied):
            local = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
            print(f"Combined synthetic preview: http://127.0.0.1:{local.server_address[1]}/#posts/session/rehearsal-session", flush=True)
            print("BUILD project: " + project["id"], flush=True)
            try:
                local.serve_forever()
            except KeyboardInterrupt:
                pass
            finally:
                local.server_close()
