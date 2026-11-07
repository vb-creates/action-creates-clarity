"""Offline POSTS host for an explicitly backed-up existing Brain Dump evaluation.

No new database, source copy, general app initialization or live-provider option.
"""
import argparse
import hashlib
import json
import re
import sqlite3
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from contextlib import closing
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from tools.shared_writing_runtime import offline_runtime

ASSETS = {"/project-context.js","/contextual-learn.js","/storage-owners.js","/brain-dump.js", "/native-brain-dump.js", "/discoveries.js", "/", "/app.js", "/posts.js", "/short-posts.js", "/conversation-posts.js",
          "/native-writing.js", "/long-posts.js", "/newsletter.js", "/voice-selection.js", "/conversation-scroll.js",
          "/learn-refresh.js", "/learn-reading.js", "/build-git.js", "/build-codex.js", "/styles.css", "/icon.svg"}


def verified_evaluation(manifest_path):
    from src.shared_writing import existing_path, fingerprint, assert_preserved
    manifest = json.loads(existing_path(manifest_path).read_text(encoding="utf8"))
    source, backup = existing_path(manifest["source"]), existing_path(manifest["backup"])
    if backup == source or hashlib.sha256(backup.read_bytes()).hexdigest() != manifest["backup_file_sha256"]:
        raise RuntimeError("Verified, separate, unchanged backup required.")
    marker = json.loads(existing_path(source.parent / "evaluation-session.json").read_text(encoding="utf8"))
    if marker != {"session": source.parent.name, "profile": "brain-dump-real-ai", "version": 1}:
        raise RuntimeError("Only the approved marked Brain Dump evaluation is supported.")
    stat = source.stat()
    if [str(stat.st_dev), str(stat.st_ino)] != manifest["source_identity"]:
        raise RuntimeError("The authoritative database was replaced; refusing the handoff.")
    with closing(sqlite3.connect(backup.as_uri() + "?mode=ro", uri=True)) as con:
        before = fingerprint(con)
    with closing(sqlite3.connect(source.as_uri() + "?mode=ro", uri=True)) as con:
        con.execute("BEGIN")
        after = fingerprint(con)
    # A restart may contain new POSTS rows, but none of the original source records
    # or base schema may silently differ from the verified handoff backup.
    assert_preserved(before, after)
    if before["user_version"] != 9 or before["integrity"] != ["ok"] or before["foreign_keys"]:
        raise RuntimeError("Backup integrity check failed.")
    return source


def make_handler(db, *, provider=None, generation=None, long_posts=None, newsletter=None, evaluation_notice=None):
    from src import server, writing_generation
    from tools.preview_short_posts import mock_posts
    class EvaluationGeneration(writing_generation.WritingGeneration):
        def generate(self, data):
            if not isinstance(data, dict) or not isinstance(data.get("source"), dict) or data["source"].get("type") != "brain_dump_conversation":
                raise ValueError("This bounded evaluation generates only from explicitly selected saved Brain Dump conversations.")
            return super().generate(data)

    generation = generation or EvaluationGeneration(db, mock_provider=provider if provider is not None else mock_posts)
    from src.writing_long import LongPosts, scripted
    long_posts = long_posts or LongPosts(db, mock_provider=scripted)
    from src.newsletter import Newsletter, scripted as scripted_newsletter
    newsletter = newsletter or Newsletter(db, mock_provider=scripted_newsletter)
    base = server.make_handler(db, generation, long_posts, newsletter)

    class Handler(base):
        def log_message(self, format, *args):
            pass  # No private source IDs, paths or request text in runtime logs.

        def respond(self, status, payload, content_type="application/json; charset=utf-8"):
            if isinstance(payload, bytes) and content_type.startswith("text/html"):
                notice = (b'<p class="notice" role="status">Shared Brain Dump evaluation: original saved records. '
                          b'Offline only; writing checks are scripted, not AI writing. '
                          b'AI conversation replies and connected ingestion are disabled.</p>')
                if evaluation_notice is not None:
                    from html import escape
                    notice = ('<p class="notice" role="status">' + escape(evaluation_notice) + "</p>").encode("utf8")
                payload = payload.replace(b"<body>", b"<body>" + notice)
            return super().respond(status, payload, content_type)

        def do_GET(self):
            if not self.safe_origin():
                return self.respond(403, {"error": "Local access only"})
            path = urlparse(self.path).path
            # Empty bootstrap collections avoid scanning unrelated memory/BUILD.
            if path in {"/api/memory", "/api/learn", "/api/build/projects"}:
                return self.respond(200, {"person": [], "business": []} if path == "/api/memory" else [])
            allowed = path in ASSETS or path in {"/api/config", "/api/sessions", "/api/writing", "/api/posts/brain-dumps", "/api/posts/voice-preferences", "/api/newsletter"}
            allowed = allowed or bool(re.fullmatch(r"/api/(?:writing|writing-generation|long-posts|newsletter)/[A-Za-z0-9_-]{1,80}", path))
            allowed = allowed or bool(re.fullmatch(r"/api/posts/brain-dumps/[A-Za-z0-9_-]{1,80}(?:/writing-generations|/long-posts)?", path))
            allowed = allowed or bool(re.fullmatch(r"/api/sessions/[A-Za-z0-9_-]{1,80}(?:/writing|/writing-generations)?", path))
            if path == "/api/export":
                # Writing-only export; V2 transcript/discovery ledgers remain in
                # their authoritative database, never silently replaced or omitted
                # from a response that claims to be a full Brain Dump export.
                from src.posts import WritingStore
                from src.writing_conversations import ConversationWritingSources
                return self.respond(200, {"scope": "posts-writing-only", "writing_drafts": WritingStore(db).all(),
                    "writing_generations": generation.export(), "long_post_generations": long_posts.export(), "newsletter_generations": newsletter.export(),
                    "posts_voice_preferences": ConversationWritingSources(db).preferences(),
                    "notice": "Writing only. Original Brain Dump records remain in the shared evaluation database."})
            if not allowed:
                return self.respond(403, {"error": "This offline host exposes saved writing sources and POSTS only. Brain Dump replies and connected features are disabled."})
            return super().do_GET()

        def mutate(self):
            if not self.safe_origin():
                return self.respond(403, {"error": "Local access only"})
            path = urlparse(self.path).path
            allowed = self.command == "POST" and (
                path in {"/api/posts/voice-preferences", "/api/writing-generation", "/api/long-posts", "/api/newsletter", "/api/newsletter/prepare"}
                or re.fullmatch(r"/api/posts/brain-dumps/[A-Za-z0-9_-]{1,80}/(?:permission|prepare-writing|long-posts/prepare)", path)
                or re.fullmatch(r"/api/writing/[A-Za-z0-9_-]{1,80}/duplicate", path))
            allowed = allowed or self.command == "PATCH" and re.fullmatch(r"/api/writing/[A-Za-z0-9_-]{1,80}", path)
            if not allowed:
                return self.respond(403, {"error": "Only explicitly consented local writing actions are enabled. Source messages, AI replies and BUILD cannot be changed."})
            return super().mutate()

    return Handler


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--backup-manifest", required=True)
    parser.add_argument("--port", type=int, default=8012)
    args = parser.parse_args()
    if not 1024 <= args.port <= 65535:
        parser.error("Use a local evaluation port from 1024 to 65535.")
    # Validate before installing the one-database audit guard, without importing
    # configuration/.env. The import below is performed under a bootstrap guard.
    raw = json.loads(Path(args.backup_manifest).read_text(encoding="utf8"))
    database = Path(raw["source"]).absolute()
    # Backup verification needs read-only access to the explicit backup as well;
    # perform it in a credential-free offline bootstrap, then pin runtime to source.
    from contextlib import ExitStack
    from unittest.mock import patch
    import os
    exists = Path.exists
    with ExitStack() as bootstrap:
        bootstrap.enter_context(patch.dict(os.environ, {"ACC_AI_MODE": "offline", "OPENAI_API_KEY": "", "SOCIALDATA_API_KEY": "", "ACC_SOCIAL_PROVIDER": "disabled", "OPENAI_MODEL": "offline-only"}))
        bootstrap.enter_context(patch.object(Path, "exists", lambda p: False if p.name == ".env" else exists(p)))
        database = verified_evaluation(args.backup_manifest)
    with offline_runtime(database):
        from src.shared_writing import SharedWritingDatabase
        # Bind first. An occupied port cannot trigger any migration.
        local = ThreadingHTTPServer(("127.0.0.1", args.port), BaseHTTPRequestHandler)
        try:
            db = SharedWritingDatabase(database)
            local.RequestHandlerClass = make_handler(db)
            print(f"OFFLINE SHARED POSTS: http://127.0.0.1:{args.port}/#posts", flush=True)
            print("Same authoritative Brain Dump database; no source copies, AI, credentials or ingestion. Scripted writing checks require consent.", flush=True)
            local.serve_forever()
        finally:
            local.server_close()


if __name__ == "__main__":
    main()
