"""Disposable Long Post product preview. Synthetic saved V2 records only; no source import."""
import argparse
import json
import re
import sys
import uuid
from pathlib import Path
from http.server import ThreadingHTTPServer

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from tools.rehearsal_runtime import offline_runtime


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--session")
    parser.add_argument("--port", type=int, default=0)
    args = parser.parse_args()
    if args.session is not None and not re.fullmatch(r"[0-9a-f]{32}", args.session):
        parser.error("Use an existing disposable session identity.")
    identity = args.session or uuid.uuid4().hex
    folder = ROOT / ".test-tmp" / ("long-posts-preview-" + identity)
    for part in (folder.parent, folder):
        if part.is_symlink() or part.is_junction() or part.resolve() != part.absolute():
            raise RuntimeError("Redirected disposable storage refused.")
    marker, database = folder / "preview.json", folder / "preview.sqlite3"
    expected = {"kind":"long-posts-synthetic-offline","session":identity}
    if args.session:
        if not database.is_file() or not marker.is_file() or json.loads(marker.read_text(encoding="utf8")) != expected:
            raise RuntimeError("Existing marked session required; no reset.")
    else:
        folder.mkdir(parents=True, exist_ok=False)
        marker.write_text(json.dumps(expected), encoding="utf8")
    if database.is_symlink() or database.is_junction():
        raise RuntimeError("Redirected database refused.")
    with offline_runtime():
        from src.db import Database
        from tools.serve_shared_writing import make_handler
        db = Database(database)
        if not args.session:
            data = json.loads((ROOT / "data-samples" / "long-post-brain-dump.json").read_text(encoding="utf8"))
            db.create_conversation({"id":"synthetic-long-source","title":data["title"],"date":"2026-10-26"})
            with db.connect() as con:
                con.execute("CREATE TABLE brain_dump_threads(conversation_id TEXT PRIMARY KEY REFERENCES conversation_sessions(id),version INTEGER NOT NULL DEFAULT 2,paused_at TEXT)")
                con.execute("INSERT INTO brain_dump_threads(conversation_id) VALUES('synthetic-long-source')")
                for seq, text in enumerate(data["messages"], 1):
                    con.execute("INSERT INTO conversation_turns(id,conversation_id,sequence,speaker,text,input_method,created_at) VALUES(?,?,?,'user',?,'text',?)",
                                ("synthetic-long-message-" + str(seq), "synthetic-long-source", seq, text, "2026-10-26T08:00:00+00:00"))
        local = ThreadingHTTPServer(("127.0.0.1", args.port), make_handler(db, evaluation_notice="Synthetic saved V2 fixture only. Offline scripted topics and writing, NOT AI. No genuine conversation data, external providers or ingestion."))
        print(f"OFFLINE LONG POST PREVIEW: http://127.0.0.1:{local.server_address[1]}/#posts/long/synthetic-long-source", flush=True)
        print(f"Synthetic only. Resume --session {identity}. No real histories, AI, credentials or ingestion.", flush=True)
        try:
            local.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            local.server_close()


if __name__ == "__main__":
    main()
