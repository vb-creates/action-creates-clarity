"""Offline-only guard for the disposable POSTS + Phase 4B rehearsal."""
import ipaddress
import os
import socket
import sys
import tempfile
from contextlib import ExitStack, contextmanager
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parent.parent
FIXTURES = ROOT / ".test-tmp"
automatic_ingestion_attempts = []
_audit_installed = False


def _fixture_path(value):
    from urllib.parse import unquote, urlsplit
    text = str(value)
    if text == ":memory:":
        return True
    if text.startswith("file:"):
        text = unquote(urlsplit(text).path).lstrip("/") if os.name == "nt" else unquote(urlsplit(text).path)
    try:
        return Path(text).resolve().is_relative_to(FIXTURES.resolve())
    except (ValueError, OSError):
        return False


def _audit(event, args):
    if event == "sqlite3.connect" and not _fixture_path(args[0]):
        raise RuntimeError("Rehearsal permits disposable SQLite fixtures only")
    if event == "open" and isinstance(args[0], (str, bytes, os.PathLike)):
        path = Path(os.fsdecode(args[0]))
        if path.name == ".env" or (path.suffix in {".jsonl", ".sqlite", ".sqlite3", ".db"} and not _fixture_path(path)):
            raise RuntimeError("Rehearsal denies dotenv, real databases and journals")


@contextmanager
def offline_runtime():
    global _audit_installed
    FIXTURES.mkdir(exist_ok=True)
    sys.path.insert(0, str(ROOT))
    exists = Path.exists
    connect, connect_ex = socket.socket.connect, socket.socket.connect_ex
    bind, resolve = socket.socket.bind, socket.getaddrinfo

    def loopback(address):
        host = address[0] if isinstance(address, tuple) else address
        try:
            if host == "localhost" or ipaddress.ip_address(host).is_loopback:
                return
        except ValueError:
            pass
        raise RuntimeError("External networking disabled in rehearsal")

    def disabled(name):
        def skip(*args, **kwargs):
            automatic_ingestion_attempts.append(name)
            return None
        return skip

    with ExitStack() as stack:
        stack.enter_context(patch.dict(os.environ, {
            "ACC_AI_MODE": "offline", "ACC_SOCIAL_PROVIDER": "disabled",
            "ACC_SOCIAL_ANCHORS": "", "OPENAI_API_KEY": "", "SOCIALDATA_API_KEY": "",
            "ACC_DB_PATH": str(FIXTURES / "unused.sqlite3"), "OPENAI_MODEL": "synthetic-only",
            "TEMP": str(FIXTURES), "TMP": str(FIXTURES),
        }))
        stack.enter_context(patch.object(tempfile, "tempdir", str(FIXTURES)))
        stack.enter_context(patch.object(Path, "exists", lambda p: False if p == ROOT / ".env" else exists(p)))
        stack.enter_context(patch.object(socket.socket, "connect", lambda sock, addr: (loopback(addr), connect(sock, addr))[1]))
        stack.enter_context(patch.object(socket.socket, "connect_ex", lambda sock, addr: (loopback(addr), connect_ex(sock, addr))[1]))
        stack.enter_context(patch.object(socket.socket, "bind", lambda sock, addr: (loopback(addr), bind(sock, addr))[1]))
        stack.enter_context(patch.object(socket, "getaddrinfo", lambda host, *a, **k: (loopback(host), resolve(host, *a, **k))[1]))
        if not _audit_installed:
            sys.addaudithook(_audit)
            _audit_installed = True
        from src import server
        stack.enter_context(patch.object(server, "catch_up_codex", disabled("startup")))
        stack.enter_context(patch.object(server, "refresh_codex_activity", disabled("project-open")))
        yield stack
