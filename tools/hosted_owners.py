"""Hosted-only read snapshots; the existing Windows implementation is untouched.

Reads use hash-pinned in-memory SQLite, never immutable reads against a mutable
Linux file. Existing receipt validation and SQL authorizers are reused.
"""
import hashlib
import os
import sqlite3
import threading
from contextlib import closing, contextmanager
from pathlib import Path
from unittest.mock import patch

MAX_SNAPSHOT_BYTES = 16 * 1024 * 1024
_startup_lock = threading.RLock()


class SnapshotPin:
    def __init__(self, path, expected_sha256):
        self.path = Path(path)
        self.expected_sha256 = expected_sha256
        self.closed = False
        before = self._state()
        if before[""][2] > MAX_SNAPSHOT_BYTES:
            raise RuntimeError("Read-only owner exceeds the hosted snapshot memory limit.")
        if any(before[suffix] and before[suffix][2] for suffix in ("-wal", "-journal")):
            raise RuntimeError("Pending WAL/journal data cannot become a hosted snapshot.")
        # No SQL is run against this file. Verify its complete bytes first.
        with self.path.open("rb") as source:
            file_stat = os.fstat(source.fileno())
            self.blob = source.read(MAX_SNAPSHOT_BYTES + 1)
        if (len(self.blob) > MAX_SNAPSHOT_BYTES or self._state() != before
                or (file_stat.st_dev, file_stat.st_ino, file_stat.st_size, file_stat.st_mtime_ns) != before[""]
                or hashlib.sha256(self.blob).hexdigest() != expected_sha256):
            raise RuntimeError("Hosted snapshot differs from its exact approved source.")
        self.expected = before
        self.check()

    def _state(self):
        from src.shared_writing import existing_path
        states = {}
        for suffix in ("", "-wal", "-shm", "-journal"):
            path = Path(str(self.path) + suffix)
            if path.exists():
                stat = existing_path(path).stat()
                states[suffix] = (stat.st_dev, stat.st_ino, stat.st_size, stat.st_mtime_ns)
            else:
                states[suffix] = None
        if states[""] is None:
            raise RuntimeError("Hosted read-only owner disappeared.")
        return states

    def check(self):
        if self.closed or self._state() != self.expected:
            raise RuntimeError("Hosted snapshot source or sidecars changed; restart requires review.")
        with self.path.open("rb") as source:
            current = source.read(MAX_SNAPSHOT_BYTES + 1)
        if len(current) > MAX_SNAPSHOT_BYTES or hashlib.sha256(current).hexdigest() != self.expected_sha256:
            raise RuntimeError("Hosted read-only source content changed.")
        if self._state() != self.expected:
            raise RuntimeError("Hosted snapshot source changed while checking.")

    def close(self):
        self.closed = True
        self.blob = b""


def snapshot_database(spec, source_sha256):
    from src import owner_database

    class SnapshotDatabase(owner_database.ApprovedOwnerDatabase):
        def __init__(self):
            # Dependency injection during serial startup only. The original
            # constructor still checks every receipt/schema/backup/code field.
            # Restore the global Windows pin before any HTTP server is started.
            with _startup_lock, patch.object(owner_database, "_ReadOnlyOwnerPin",
                                             lambda path: SnapshotPin(path, source_sha256)):
                super().__init__(spec)
            if self.permissions or not isinstance(self._readonly_pin, SnapshotPin):
                raise RuntimeError("Only a read-only owner can use a snapshot.")

        @contextmanager
        def connect(self, *, readonly=False):
            if owner_database.identity(self.path) != self._identity:
                raise RuntimeError("The declared hosted owner file was replaced.")
            pin = self._readonly_pin
            pin.check()
            # Named private memory database: its name is this already authorized
            # owner path. mode=memory does not open/create the source disk file.
            # This preserves the existing runtime's exact owner-path audit scope.
            with closing(sqlite3.connect(self.path.as_uri() + "?mode=memory&cache=private", uri=True)) as con:
                if not hasattr(con, "deserialize"):
                    raise RuntimeError("Hosted SQLite requires the deserialize API.")
                blob = pin.blob
                if len(blob) < 100 or blob[:16] != b"SQLite format 3\x00":
                    raise RuntimeError("Invalid approved SQLite snapshot.")
                # SQLite documents that deserialized WAL headers need rollback
                # mode. Change only the memory copy, never the source bytes.
                con.deserialize(blob[:18] + b"\x01\x01" + blob[20:])
                con.row_factory = sqlite3.Row
                con.execute("PRAGMA foreign_keys=ON")
                con.execute("PRAGMA query_only=ON")
                con.set_authorizer(owner_database.write_authorizer(frozenset()))
                try:
                    yield con
                finally:
                    pin.check()

    return SnapshotDatabase()


def open_hosted_registry(manifest, snapshots):
    from src.owner_config import load_json
    from src.owner_database import ApprovedOwnerDatabase
    from src.storage_owners import OwnerRegistry, StorageOwner
    owners = []
    try:
        for spec in manifest["owners"]:
            receipt = load_json(spec["receipt"])
            if not receipt["permissions"]:
                if spec["id"] not in snapshots:
                    raise RuntimeError("Explicit read-only snapshot approval is required.")
                db = snapshot_database(spec, snapshots[spec["id"]])
            else:
                if spec["id"] in snapshots:
                    raise RuntimeError("Writable owners cannot be relabelled as snapshots.")
                db = ApprovedOwnerDatabase(spec)
            owners.append(StorageOwner(spec["id"], spec["label"], spec["role"], db))
        if set(snapshots) != {o.id for o in owners if not o.permissions}:
            raise RuntimeError("Snapshot identities do not match the owner manifest.")
        return OwnerRegistry(manifest, owners)
    except BaseException:
        for owner in owners:
            pin = getattr(owner.db, "_readonly_pin", None)
            if pin:
                pin.close()
        raise
