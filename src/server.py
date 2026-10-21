"""Loopback HTTP server: static UI plus a small JSON API."""

import argparse
import json
import mimetypes
import re
import threading
from datetime import date
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse

from src.config import DB_PATH, MODEL, PORT, ROOT, ai_enabled
from src.db import Database
from src.posts import WritingStore, exact_fields, strict_json
from src.build_codex_context import (
    authorize_project_codex, authorize_project_codex_activity, discover_project_codex, project_codex_connection, revoke_project_codex,
)
from src.codex_activity_ingestion import catch_up_codex, ingest_project_codex, refresh_codex_activity
from src.git_response_guard import git_authorization_fence
from src.build_git_context import (
    authorize_project_repository, open_build_project, project_git_connection,
    refresh_project_git, revoke_project_repository,
)
from src.processing import (finalize_conversation, parse_candidates, process_session,
                            refresh_session_learn, retry_conversation_turn, retry_learn, submit_conversation_turn)

STATIC = ROOT / "src" / "static"


def validate_session(data):
    if not isinstance(data, dict):
        raise ValueError("Expected a session object")
    for key, limit in [("id", 80), ("date", 10), ("title", 120), ("raw_brain_dump", 100000), ("networking_input", 50000)]:
        value = data.get(key, "" if key == "networking_input" else None)
        if not isinstance(value, str) or len(value) > limit or (key != "networking_input" and not value.strip()):
            raise ValueError(f"Provide a valid {key.replace('_', ' ')} (up to {limit:,} characters).")
        data[key] = value
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", data["id"]):
        raise ValueError("Invalid session ID")
    if date.fromisoformat(data["date"]).isoformat() != data["date"]:
        raise ValueError("Use a YYYY-MM-DD date")
    parse_candidates(data["networking_input"])
    return data


def validate_clarification_answer(data):
    if set(data) != {"answer"} or not isinstance(data.get("answer"), str):
        raise ValueError("Provide one clarification answer.")
    answer = data["answer"]
    if not answer.strip() or len(answer) > 10000:
        raise ValueError("Provide a nonempty clarification answer of up to 10,000 characters.")
    return answer


def validate_conversation(data):
    if not isinstance(data, dict):
        raise ValueError("Expected a conversation object")
    if set(data) != {"id", "date", "title"}:
        raise ValueError("Provide only id, date, and title for a conversation.")
    for key, limit in [("id", 80), ("date", 10), ("title", 120)]:
        value = data.get(key)
        if not isinstance(value, str) or not value.strip() or len(value) > limit:
            raise ValueError(f"Provide a valid {key} (up to {limit:,} characters).")
        data[key] = value
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", data["id"]):
        raise ValueError("Invalid conversation ID")
    if date.fromisoformat(data["date"]).isoformat() != data["date"]:
        raise ValueError("Use a YYYY-MM-DD date")
    return data


def validate_conversation_turn(data):
    if set(data) != {"text", "input_method"}:
        raise ValueError("Provide text and input_method for one conversation turn.")
    text, input_method = data.get("text"), data.get("input_method")
    if not isinstance(text, str) or not text.strip() or len(text) > 10000:
        raise ValueError("Provide a nonempty turn of up to 10,000 characters.")
    if input_method not in {"text", "voice"}:
        raise ValueError("input_method must be text or voice.")
    return text, input_method


def validate_build_project_confirmation(data):
    if set(data) != {"conversation_id", "name", "description"}:
        raise ValueError("Provide the BUILD conversation, project name, and description.")
    conversation_id, name, description = data["conversation_id"], data["name"], data["description"]
    if not isinstance(conversation_id, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", conversation_id):
        raise ValueError("Provide a valid BUILD conversation.")
    if not isinstance(name, str) or not name.strip() or len(name) > 120:
        raise ValueError("Provide a project name of up to 120 characters.")
    if not isinstance(description, str) or len(description) > 1000:
        raise ValueError("Provide a project description of up to 1,000 characters.")
    return conversation_id, name.strip(), description.strip()


def validate_build_project_update(data):
    allowed = {"name", "description", "status"}
    if not data or not set(data).issubset(allowed):
        raise ValueError("Provide project name, description, or status.")
    return data


def make_handler(db):
    writing = WritingStore(db)

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format, *args):
            # Log route/status only, never thought text or provider payloads.
            print(f"[{self.log_date_time_string()}] {format % args}", flush=True)

        def respond(self, status, payload, content_type="application/json; charset=utf-8"):
            body = json.dumps(payload, ensure_ascii=False).encode() if not isinstance(payload, bytes) else payload
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'self'")
            self.end_headers()
            try:
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError):
                pass

        def safe_origin(self):
            port = self.server.server_address[1]
            hosts = {f"127.0.0.1:{port}", f"localhost:{port}"}
            if self.headers.get("Host") not in hosts:
                return False
            origin = self.headers.get("Origin")
            return not origin or origin in {f"http://{host}" for host in hosts}

        def respond_codex(self, project_id, payload):
            # Rehydrate under the same single-process fence as Disconnect. A
            # prepared discovery response cannot publish a revoked summary.
            # Loopback transmission is bounded; no SQLite transaction spans it.
            with git_authorization_fence(db.path):
                payload["codex_connection"] = project_codex_connection(db, project_id)
                if isinstance(payload.get("conversation"), dict):
                    payload["conversation"]["codex_connection"] = payload["codex_connection"]
                old_timeout = self.connection.gettimeout()
                try:
                    self.connection.settimeout(5)
                    return self.respond(200, payload)
                finally:
                    self.connection.settimeout(old_timeout)

        def do_GET(self):
            if not self.safe_origin():
                return self.respond(403, {"error": "Local access only"})
            path = urlparse(self.path).path
            try:
                if path == "/api/config":
                    return self.respond(200, {"mode": "ai" if ai_enabled() else "offline", "model": MODEL, "today": date.today().isoformat()})
                if path == "/api/sessions":
                    return self.respond(200, db.list_sessions())
                match = re.fullmatch(r"/api/sessions/([A-Za-z0-9_-]{1,80})/writing", path)
                if match:
                    return self.respond(200, writing.list(match[1]))
                match = re.fullmatch(r"/api/writing/([A-Za-z0-9_-]{1,80})", path)
                if match:
                    return self.respond(200, writing.get(match[1]))
                if path == "/api/learn":
                    return self.respond(200, db.list_learn_runs())
                if path == "/api/build/projects":
                    return self.respond(200, db.list_build_projects())
                if re.fullmatch(r"/api/build/projects/[A-Za-z0-9_-]+", path):
                    project_id = path.rsplit("/", 1)[1]
                    refresh_codex_activity(db, project_id)
                    return self.respond_codex(project_id, open_build_project(db, project_id))
                if re.fullmatch(r"/api/learn/[A-Za-z0-9_-]+", path):
                    return self.respond(200, db.get_learn_run(path.rsplit("/", 1)[1]))
                if re.fullmatch(r"/api/conversations/[A-Za-z0-9_-]+", path):
                    conversation = db.get_conversation(path.rsplit("/", 1)[1])
                    if conversation["purpose"] == "build_project" and conversation["project_id"]:
                        conversation["git_connection"] = project_git_connection(db, conversation["project_id"])
                        return self.respond_codex(conversation["project_id"], conversation)
                    return self.respond(200, conversation)
                if re.fullmatch(r"/api/sessions/[A-Za-z0-9_-]+", path):
                    return self.respond(200, db.get_session(path.rsplit("/", 1)[1]))
                if path == "/api/memory":
                    return self.respond(200, db.memory())
                if path == "/api/export":
                    return self.respond(200, db.export())
                if path == "/api/sample":
                    return self.respond(200, (ROOT / "data-samples" / "september-4.json").read_bytes())
                filename = {"/": "index.html", "/app.js": "app.js", "/posts.js": "posts.js", "/voice-selection.js": "voice-selection.js", "/conversation-scroll.js": "conversation-scroll.js", "/learn-refresh.js": "learn-refresh.js", "/build-git.js": "build-git.js", "/build-codex.js": "build-codex.js", "/styles.css": "styles.css", "/icon.svg": "icon.svg"}.get(path)
                if filename:
                    mime = mimetypes.guess_type(filename)[0] or "application/octet-stream"
                    return self.respond(200, (STATIC / filename).read_bytes(), mime + "; charset=utf-8")
                self.respond(404, {"error": "Not found"})
            except KeyError:
                self.respond(404, {"error": "Session not found"})
            except Exception as exc:
                print(f"Read failed: {type(exc).__name__}", flush=True)
                self.respond(500, {"error": "Could not read local data. Check the server terminal."})

        def do_POST(self):
            self.mutate()

        def do_PATCH(self):
            self.mutate()

        def mutate(self):
            if not self.safe_origin():
                return self.respond(403, {"error": "Local access only"})
            try:
                size = int(self.headers.get("Content-Length", "0"))
                if not 0 < size <= 600000:
                    raise ValueError("Request must contain JSON and be under 600 KB")
                if self.headers.get_content_type() != "application/json":
                    raise ValueError("Use application/json")
                path = urlparse(self.path).path
                raw = self.rfile.read(size)
                writing_request = path.startswith("/api/writing/") or re.fullmatch(r"/api/sessions/[^/]+/writing", path) or path.startswith("/api/posts/")
                data = strict_json(raw) if writing_request else json.loads(raw)
                if not isinstance(data, dict):
                    raise ValueError("Expected a JSON object")
                match = re.fullmatch(r"/api/sessions/([A-Za-z0-9_-]{1,80})/writing", path)
                if self.command == "POST" and match:
                    return self.respond(201, writing.create(match[1], data))
                match = re.fullmatch(r"/api/writing/([A-Za-z0-9_-]{1,80})(/duplicate)?", path)
                if match:
                    if self.command == "PATCH" and not match[2]:
                        return self.respond(200, writing.save(match[1], data))
                    if self.command == "POST" and match[2]:
                        return self.respond(201, writing.duplicate(match[1], data))
                if self.command == "POST" and path == "/api/sessions":
                    return self.respond(201, db.create_session(validate_session(data)))
                if self.command == "POST" and path == "/api/conversations":
                    return self.respond(201, db.create_conversation(validate_conversation(data)))
                if self.command == "POST" and path == "/api/build/explorations":
                    if data:
                        raise ValueError("BUILD exploration does not accept request fields.")
                    return self.respond(200, db.get_or_create_build_exploration(date.today().isoformat()))
                if self.command == "POST" and path == "/api/build/projects":
                    conversation_id, name, description = validate_build_project_confirmation(data)
                    return self.respond(201, db.create_build_project_from_exploration(conversation_id, name, description))
                codex = re.fullmatch(r"/api/build/projects/([A-Za-z0-9_-]+)/codex(?:/(revoke|discover|authorize-ingestion|ingest))?", path)
                if self.command == "POST" and codex:
                    if codex[2] == "authorize-ingestion":
                        if set(data) != {"authorized"}:
                            raise ValueError("Provide explicit activity consent.")
                        result = authorize_project_codex_activity(db, codex[1], data["authorized"])
                    elif codex[2] == "ingest":
                        if data:
                            raise ValueError("Activity ingestion does not accept request fields.")
                        ingest_project_codex(db, codex[1])
                        result = {"codex_connection": project_codex_connection(db, codex[1])}
                    elif codex[2]:
                        if data:
                            raise ValueError("Codex actions do not accept request fields.")
                        result = revoke_project_codex(db, codex[1]) if codex[2] == "revoke" else discover_project_codex(db, codex[1])
                    else:
                        if set(data) != {"source_root", "repository_path", "authorized"}:
                            raise ValueError("Provide a Codex root, repository association and explicit authorization.")
                        result = authorize_project_codex(db, codex[1], data["source_root"], data["repository_path"], data["authorized"])
                    return self.respond_codex(codex[1], result)
                match = re.fullmatch(r"/api/build/projects/([A-Za-z0-9_-]+)/repository", path)
                if self.command == "POST" and match:
                    if set(data) != {"repository_path", "authorized"}:
                        raise ValueError("Provide a repository path and explicit authorization.")
                    return self.respond(200, authorize_project_repository(db, match[1], data["repository_path"], data["authorized"]))
                match = re.fullmatch(r"/api/build/projects/([A-Za-z0-9_-]+)/repository/(revoke|capture)", path)
                if self.command == "POST" and match:
                    if data:
                        raise ValueError("Repository actions do not accept request fields.")
                    result = (revoke_project_repository(db, match[1]) if match[2] == "revoke" else
                              {"git_connection": refresh_project_git(db, match[1], force=True)})
                    return self.respond(200, result)
                match = re.fullmatch(r"/api/learn/([A-Za-z0-9_-]+)/retry", path)
                if self.command == "POST" and match:
                    if data:
                        raise ValueError("Retry does not accept request fields.")
                    return self.respond(200, retry_learn(db, match[1]))
                match = re.fullmatch(r"/api/sessions/([A-Za-z0-9_-]+)/learn/refresh", path)
                if self.command == "POST" and match:
                    if data:
                        raise ValueError("Learn refresh does not accept request fields.")
                    return self.respond(200, refresh_session_learn(db, match[1]))
                match = re.fullmatch(r"/api/learn/([A-Za-z0-9_-]+)/discuss", path)
                if self.command == "POST" and match:
                    if data:
                        raise ValueError("Discuss does not accept request fields.")
                    return self.respond(201, db.create_learn_discussion(match[1]))
                match = re.fullmatch(r"/api/conversations/([A-Za-z0-9_-]+)/turns", path)
                if self.command == "POST" and match:
                    text, input_method = validate_conversation_turn(data)
                    return self.respond(200, submit_conversation_turn(db, match[1], text, input_method))
                match = re.fullmatch(r"/api/conversations/([A-Za-z0-9_-]+)/retry", path)
                if self.command == "POST" and match:
                    if data:
                        raise ValueError("Retry does not accept request fields.")
                    return self.respond(200, retry_conversation_turn(db, match[1]))
                match = re.fullmatch(r"/api/conversations/([A-Za-z0-9_-]+)/finalize", path)
                if self.command == "POST" and match:
                    if data:
                        raise ValueError("Finish does not accept request fields.")
                    return self.respond(200, finalize_conversation(db, match[1]))
                match = re.fullmatch(r"/api/sessions/([A-Za-z0-9_-]+)/process", path)
                if self.command == "POST" and match:
                    return self.respond(200, process_session(db, match[1]))
                match = re.fullmatch(r"/api/sessions/([A-Za-z0-9_-]+)/clarification", path)
                if self.command == "POST" and match:
                    return self.respond(200, db.answer_clarification(match[1], validate_clarification_answer(data)))
                match = re.fullmatch(r"/api/networking/([A-Za-z0-9_-]+)/progress", path)
                if self.command == "PATCH" and match:
                    if set(data) != {"action", "completed"}:
                        raise ValueError("Provide one People progress action and completion state.")
                    return self.respond(200, {"progress": db.update_people_progress(match[1], data["action"], data["completed"])})
                match = re.fullmatch(r"/api/build/projects/([A-Za-z0-9_-]+)", path)
                if self.command == "PATCH" and match:
                    project = db.update_build_project(match[1], validate_build_project_update(data))
                    project["git_connection"] = project_git_connection(db, match[1])
                    if project["conversation"]:
                        project["conversation"]["git_connection"] = project["git_connection"]
                    return self.respond_codex(match[1], project)
                match = re.fullmatch(r"/api/(posts|actions)/([A-Za-z0-9_-]+)", path)
                if self.command == "PATCH" and match:
                    # Candidates remain original outputs; editable writing has its own endpoint.
                    if match[1] == "posts":
                        exact_fields(data, {"status"})
                        if not isinstance(data["status"], str):
                            raise ValueError("status must be a string.")
                    db.update_status(match[1], match[2], data.get("status"))
                    return self.respond(200, {"ok": True})
                self.respond(404, {"error": "Not found"})
            except (ValueError, TypeError) as exc:
                self.respond(400, {"error": str(exc) if isinstance(exc, ValueError) else "Invalid request fields"})
            except KeyError:
                self.respond(404, {"error": "Record not found"})
            except BlockingIOError as exc:
                self.respond(409, {"error": str(exc)})
            except RuntimeError as exc:
                self.respond(503, {"error": str(exc)})
            except Exception as exc:
                print(f"Write failed: {type(exc).__name__}", flush=True)
                self.respond(500, {"error": "Processing failed. Any saved raw session is safe in History; you can retry there."})
    return Handler


def main():
    parser = argparse.ArgumentParser(description="Action Creates Clarity local server")
    parser.add_argument("--port", type=int, default=PORT)
    parser.add_argument("--db", default=str(DB_PATH), help="SQLite path (use a separate path for test data)")
    args = parser.parse_args()
    db = Database(args.db)
    server = ThreadingHTTPServer(("127.0.0.1", args.port), make_handler(db))
    threading.Thread(target=catch_up_codex, args=(db,), daemon=True, name="codex-startup-catch-up").start()
    print(f"Action Creates Clarity: http://127.0.0.1:{args.port}", flush=True)
    print(f"Mode: {'AI' if ai_enabled() else 'offline preview'} | Database: {db.path.resolve()}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
