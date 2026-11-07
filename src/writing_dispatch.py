"""Single-process fence for writing consent mutations and HTTPS transmission."""
import os
import threading
from contextlib import contextmanager

_locks = {}
_guard = threading.Lock()


@contextmanager
def authorization_fence(path):
    key = os.path.normcase(os.path.realpath(path))
    with _guard:
        lock = _locks.setdefault(key, threading.RLock())
    with lock:
        yield
