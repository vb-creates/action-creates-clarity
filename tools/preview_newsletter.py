"""Disposable Newsletter product preview. Synthetic saved records; paid AI/ingestion denied."""
import argparse
import json
import re
import sys
import uuid
from datetime import datetime,timedelta,timezone
from pathlib import Path
from http.server import ThreadingHTTPServer

ROOT=Path(__file__).resolve().parent.parent
sys.path.insert(0,str(ROOT))
from tools.rehearsal_runtime import offline_runtime


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--session")
    parser.add_argument("--port",type=int,default=0)
    args=parser.parse_args()
    if args.session is not None and not re.fullmatch(r"[0-9a-f]{32}",args.session):
        parser.error("Use an existing marked disposable session.")
    identity=args.session or uuid.uuid4().hex
    folder=ROOT/".test-tmp"/("newsletter-preview-"+identity)
    for part in (folder.parent,folder):
        if part.is_symlink() or part.is_junction() or part.resolve()!=part.absolute():
            raise RuntimeError("Redirected disposable storage refused.")
    marker,database=folder/"preview.json",folder/"preview.sqlite3"
    expected={"kind":"newsletter-synthetic-offline","session":identity}
    if args.session:
        if not database.is_file() or not marker.is_file() or json.loads(marker.read_text(encoding="utf8"))!=expected:
            raise RuntimeError("Existing marked session required; no reset.")
    else:
        folder.mkdir(parents=True,exist_ok=False)
        marker.write_text(json.dumps(expected),encoding="utf8")
    if database.is_symlink() or database.is_junction():
        raise RuntimeError("Redirected disposable database refused.")
    with offline_runtime():
        from src.db import Database
        from src.newsletter import Newsletter,scripted
        from src.writing_conversations import ConversationWritingSources
        from tools.serve_shared_writing import make_handler
        db=Database(database)
        if not args.session:
            samples=json.loads((ROOT/"data-samples"/"long-post-brain-dump.json").read_text(encoding="utf8"))["messages"]
            with db.connect() as con:
                con.execute("CREATE TABLE brain_dump_threads(conversation_id TEXT PRIMARY KEY REFERENCES conversation_sessions(id),version INTEGER NOT NULL DEFAULT 2,paused_at TEXT)")
            for index in range(3):
                identifier="synthetic-newsletter-source-"+str(index+1)
                saved=datetime.now(timezone.utc)-timedelta(days=5-index)
                db.create_conversation({"id":identifier,"title":"Synthetic Brain Dump "+str(index+1)+" — NOT founder material","date":saved.date().isoformat()})
                with db.connect() as con:
                    con.execute("UPDATE conversation_sessions SET created_at=?,updated_at=? WHERE id=?",(saved.isoformat(),saved.isoformat(),identifier))
                    con.execute("INSERT INTO brain_dump_threads(conversation_id) VALUES(?)",(identifier,))
                    con.execute("INSERT INTO conversation_turns(id,conversation_id,sequence,speaker,text,input_method,created_at) VALUES(?,?,1,'user',?,'text',?)",
                                (identifier+"-message",identifier,samples[index]+"\n\n"+samples[(index+1)%3],saved.isoformat()))
                ConversationWritingSources(db).authorize(identifier,{"revision":0,"allow_content":True})
        service=Newsletter(db,mock_provider=scripted)
        handler=make_handler(db,newsletter=service,evaluation_notice="Synthetic Newsletter fixture only. Three separate fictional saved Brain Dumps with fixture-only writing permissions. Topics and drafts are scripted, NOT AI. No real history, credentials, providers, ingestion or sending.")
        server=ThreadingHTTPServer(("127.0.0.1",args.port),handler)
        print(f"OFFLINE NEWSLETTER PREVIEW: http://127.0.0.1:{server.server_address[1]}/#posts/newsletter",flush=True)
        print(f"Resume --session {identity}. Existing founder data and previews are untouched.",flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            server.server_close()


if __name__=="__main__":
    main()
