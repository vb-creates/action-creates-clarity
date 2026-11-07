"""Offline runtime pinned to ONE explicitly approved evaluation database."""
import ipaddress
import os
import socket
import sys
from contextlib import ExitStack, contextmanager
from pathlib import Path
from unittest.mock import patch
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parent.parent
_allowed_database = None
_installed = False
_allowed_ledger = None
_allowed_ledgers = frozenset()


def _database_path(value):
    text = os.fsdecode(value)
    if text.startswith("file:"):
        text = unquote(urlsplit(text).path)
        if os.name == "nt":
            text = text.lstrip("/")
    return Path(text).resolve()


def _audit(event, args):
    if _allowed_database is None:
        return
    if event == "sqlite3.connect" and _database_path(args[0]) not in ({_allowed_database, _allowed_ledger} | _allowed_ledgers):
        raise RuntimeError("Only the approved shared evaluation database may be opened.")
    if event == "open" and isinstance(args[0], (str, bytes, os.PathLike)):
        path = Path(os.fsdecode(args[0]))
        if path.name == ".env" or path.suffix in {".jsonl", ".db", ".sqlite", ".sqlite3"}:
            if path.name == ".env" or path.suffix == ".jsonl" or path.resolve() not in ({_allowed_database, _allowed_ledger} | _allowed_ledgers):
                raise RuntimeError("Credentials, journals and unrelated databases are disabled.")


def denied(*args, **kwargs):
    raise RuntimeError("External AI, connected ingestion and conversation mutation are disabled in this evaluation.")


@contextmanager
def offline_runtime(database, *, evaluation_ledger=None, evaluation_ledgers=()):
    global _allowed_database, _allowed_ledger, _allowed_ledgers, _installed
    if _allowed_database is not None:
        raise RuntimeError("Only one shared evaluation runtime is supported per process.")
    extra = frozenset(Path(p).resolve() for p in evaluation_ledgers)
    if len(extra) > 2 or (extra and evaluation_ledger is not None) or Path(database).resolve() in extra:
        raise ValueError('At most two explicit separate stage ledgers are supported.')
    _allowed_ledgers = extra
    _allowed_database = Path(database).resolve()
    _allowed_ledger = Path(evaluation_ledger).resolve() if evaluation_ledger is not None else None
    if _allowed_ledger == _allowed_database:
        _allowed_database = _allowed_ledger = None
        raise ValueError("Evaluation ledger must be separate from the source database.")
    if not _installed:
        sys.addaudithook(_audit)
        _installed = True
    exists = Path.exists
    connect, connect_ex, bind, resolve = socket.socket.connect, socket.socket.connect_ex, socket.socket.bind, socket.getaddrinfo

    def loopback(address):
        host = address[0] if isinstance(address, tuple) else address
        try:
            if host == "localhost" or ipaddress.ip_address(host).is_loopback:
                return
        except ValueError:
            pass
        denied()

    try:
        with ExitStack() as stack:
            stack.enter_context(patch.dict(os.environ, {
                "ACC_AI_MODE": "offline", "ACC_SOCIAL_PROVIDER": "disabled",
                "ACC_SOCIAL_ANCHORS": "", "OPENAI_API_KEY": "", "SOCIALDATA_API_KEY": "",
                "ACC_DB_PATH": str(_allowed_database), "OPENAI_MODEL": "offline-only",
            }))
            stack.enter_context(patch.object(Path, "exists", lambda p: False if p.name == ".env" else exists(p)))
            stack.enter_context(patch.object(socket.socket, "connect", lambda sock, addr: (loopback(addr), connect(sock, addr))[1]))
            stack.enter_context(patch.object(socket.socket, "connect_ex", lambda sock, addr: (loopback(addr), connect_ex(sock, addr))[1]))
            stack.enter_context(patch.object(socket.socket, "bind", lambda sock, addr: (loopback(addr), bind(sock, addr))[1]))
            stack.enter_context(patch.object(socket, "getaddrinfo", lambda host, *a, **k: (loopback(host), resolve(host, *a, **k))[1]))
            from src import processing, server, writing_generation
            from src.codex_activity_adapter import LocalCodexMetadataAdapter
            for name in ("call_openai", "call_conversation_response", "call_learn_web", "open_conversation_request"):
                stack.enter_context(patch.object(processing, name, denied))
            stack.enter_context(patch.object(writing_generation, "call_writing_provider", denied))
            for name in ("catch_up_codex", "refresh_codex_activity", "ingest_project_codex"):
                stack.enter_context(patch.object(server, name, denied))
            stack.enter_context(patch.object(LocalCodexMetadataAdapter, "discover", denied))
            yield
    finally:
        _allowed_database = None
        _allowed_ledger = None
        _allowed_ledgers = frozenset()
