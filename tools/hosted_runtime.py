"""Hosted process bootstrap and bounded server; no provider/owner activation."""
import os
import re
import signal
import threading
from contextlib import ExitStack, contextmanager
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch


@contextmanager
def bootstrap():
    exists = Path.exists
    with ExitStack() as stack:
        stack.enter_context(patch.object(Path, "exists", lambda p: False if p.name == ".env" else exists(p)))
        stack.enter_context(patch.dict(os.environ, {"ACC_AI_MODE": "offline", "ACC_SOCIAL_PROVIDER": "disabled",
            "OPENAI_API_KEY": "", "SOCIALDATA_API_KEY": "", "OPENAI_MODEL": "offline-only"}))
        yield


def service_config(environ=None):
    environ = os.environ if environ is None else environ
    direct, filename = environ.get("ACC_BACKEND_TOKEN", ""), environ.get("ACC_BACKEND_TOKEN_FILE", "")
    if bool(direct) == bool(filename):
        raise ValueError("Provide exactly one service token source.")
    if filename:
        path = Path(filename)
        if not path.is_absolute() or path.is_symlink() or not path.is_file() or path.stat().st_size > 1024:
            raise ValueError("Use an explicit bounded service secret file.")
        direct = path.read_text(encoding="utf8").strip()
    if not re.fullmatch(r"[A-Za-z0-9_-]{32,256}", direct):
        raise ValueError("Service token must contain 32–256 URL-safe random characters.")
    return {"token": direct, "site_origin": environ.get("ACC_SITE_ORIGIN", ""),
            "site_user": environ.get("ACC_OWNER_ID", "")}


class BoundedServer(ThreadingHTTPServer):
    daemon_threads = False
    block_on_close = True
    request_queue_size = 8

    def __init__(self, *args, max_requests=4, **kwargs):
        self._slots = threading.BoundedSemaphore(max_requests)
        super().__init__(*args, **kwargs)

    def get_request(self):
        connection, address = super().get_request()
        connection.settimeout(15)
        return connection, address

    def process_request(self, request, address):
        if not self._slots.acquire(blocking=False):
            try:
                request.sendall(b"HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\nConnection: close\r\nCache-Control: no-store\r\n\r\n")
            finally:
                self.shutdown_request(request)
            return
        try:
            super().process_request(request, address)
        except BaseException:
            self._slots.release()
            raise

    def process_request_thread(self, request, address):
        try:
            super().process_request_thread(request, address)
        finally:
            self._slots.release()


def shutdown_signals(server):
    def stop(*_):
        threading.Thread(target=server.shutdown, daemon=True).start()
    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)


@contextmanager
def instance_lock(path):
    """Cooperative kernel lock: a second hosted process cannot own this volume."""
    path = Path(path)
    if path.is_symlink() or path.resolve() != path.absolute():
        raise ValueError("Instance lock must stay inside explicit writable owner storage.")
    handle = path.open("a+b")
    locked = False
    try:
        if os.name == "nt":
            import msvcrt
            if path.stat().st_size == 0:
                handle.write(b"0"); handle.flush()
            handle.seek(0)
            msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        locked = True
        yield
    except OSError as exc:
        if not locked:
            raise RuntimeError("Another ACC backend process holds this storage volume.") from exc
        raise
    finally:
        if locked:
            if os.name == "nt":
                import msvcrt
                handle.seek(0)
                msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                import fcntl
                fcntl.flock(handle.fileno(), fcntl.LOCK_UN)
        handle.close()
