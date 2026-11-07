"""Offline runtime for an explicit four-owner bundle; no default database."""
import ipaddress
import contextvars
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
_source_databases = frozenset()
_native_network_enabled=False
_native_network=contextvars.ContextVar('acc_native_ai_network',default=None)
_notion_network_enabled=False

@contextmanager
def notion_context_network():
    if not _notion_network_enabled:raise RuntimeError('Notion has no separately approved source authorization.')
    token=_native_network.set({'ips':set(),'host':'mcp.notion.com'})
    try:yield
    finally:_native_network.reset(token)

@contextmanager
def native_provider_network():
    if not _native_network_enabled:raise RuntimeError('Native provider traffic has no separately approved allowance.')
    token=_native_network.set({'ips':set()})
    try:yield
    finally:_native_network.reset(token)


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
    if event == "sqlite3.connect" and _database_path(args[0]) not in _source_databases:
        raise RuntimeError("Only declared owner/backup files may be accessed.")
    if event == "open" and isinstance(args[0], (str, bytes, os.PathLike)):
        path = Path(os.fsdecode(args[0]))
        if path.name == ".env" or path.suffix in {".jsonl", ".db", ".sqlite", ".sqlite3"}:
            if path.name == ".env" or path.suffix == ".jsonl" or path.resolve() not in ({_allowed_database, _allowed_ledger} | _allowed_ledgers):
                raise RuntimeError("Credentials, journals and unrelated databases are disabled.")


def denied(*args, **kwargs):
    raise RuntimeError("External AI, connected ingestion and conversation mutation are disabled in this evaluation.")


@contextmanager
def offline_runtime(databases, *, backups=(), allow_native_ai=False, writing_ledgers=(), allow_notion=False):
    global _allowed_database, _allowed_ledger, _allowed_ledgers, _installed, _source_databases, _native_network_enabled, _notion_network_enabled
    paths=tuple(Path(p).resolve() for p in databases)
    approved_backups=frozenset(Path(p).resolve() for p in backups)
    if _allowed_database is not None or len(paths)!=4 or len(set(paths))!=4:
        raise RuntimeError("Exactly four explicit retained sources are required.")
    if len(approved_backups)!=4 or approved_backups.intersection(paths):
        raise RuntimeError("Four separate verified backups are required.")
    extra=frozenset(Path(p).resolve() for p in writing_ledgers)
    if len(extra)!=len(writing_ledgers) or extra.intersection(set(paths)|approved_backups) or any(p.suffix!=".sqlite3" for p in extra):
        raise RuntimeError("Only separate explicitly approved writing allowance ledgers are permitted.")
    _native_network_enabled=allow_native_ai is True
    _notion_network_enabled=allow_notion is True
    _source_databases=frozenset(paths)|extra
    _allowed_database=paths[0]
    _allowed_ledgers=frozenset(paths[1:]) | approved_backups | extra
    _allowed_ledger=None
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

    def permitted_connect(address):
        scope=_native_network.get()
        if scope and isinstance(address,tuple) and len(address)>=2 and address[1]==443 and address[0] in scope["ips"]:
            return
        loopback(address)

    def permitted_resolve(host,*args,**kwargs):
        scope=_native_network.get()
        port=args[0] if args else kwargs.get("port")
        if scope and host==scope.get('host','api.openai.com') and port==443:
            answers=resolve(host,*args,**kwargs)
            scope["ips"].update(answer[4][0] for answer in answers)
            return answers
        loopback(host)
        return resolve(host,*args,**kwargs)

    try:
        with ExitStack() as stack:
            stack.enter_context(patch.dict(os.environ, {
                "ACC_AI_MODE": "offline", "ACC_SOCIAL_PROVIDER": "disabled",
                "ACC_SOCIAL_ANCHORS": "", "OPENAI_API_KEY": "", "SOCIALDATA_API_KEY": "",
                "ACC_DB_PATH": "__explicit_owner_required__", "OPENAI_MODEL": "offline-only",
            }))
            stack.enter_context(patch.object(Path, "exists", lambda p: False if p.name == ".env" else exists(p)))
            stack.enter_context(patch.object(socket.socket, "connect", lambda sock, addr: (permitted_connect(addr), connect(sock, addr))[1]))
            stack.enter_context(patch.object(socket.socket, "connect_ex", lambda sock, addr: (permitted_connect(addr), connect_ex(sock, addr))[1]))
            stack.enter_context(patch.object(socket.socket, "bind", lambda sock, addr: (loopback(addr), bind(sock, addr))[1]))
            stack.enter_context(patch.object(socket, "getaddrinfo", permitted_resolve))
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
        _native_network_enabled = False
        _notion_network_enabled = False
        _allowed_database = None
        _allowed_ledger = None
        _allowed_ledgers = frozenset()
        _source_databases = frozenset()
