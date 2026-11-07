"""Guard-only immutable reads and content-free preservation failures.

Not imported by the preview runtime. The operator still requires its existing
write-denying pins, exact receipts/context and empty WAL/journal checks. Only a
proven empty founder-sidecar pair may disappear at the baseline boundary or the
separately authorized final browser check; no baseline is changed, write granted
or service stop permitted by this module.
"""
import hashlib
import os
import stat
from contextlib import closing, contextmanager
from pathlib import Path
from unittest.mock import patch

NAMES = ('preview-history', 'founder-test', 'preview-native-two', 'preview-writing')
SUFFIXES = ('.sqlite3', '.sqlite3-wal', '.sqlite3-shm', '.sqlite3-journal', '-backup.sqlite3', '-access.json')
FILES = {name + suffix for name in NAMES for suffix in SUFFIXES} | {
    'research-fixture-policy-r1.json', 'research-fixture-ledger-r1.json'}
EMPTY_SHA256 = hashlib.sha256(b'').hexdigest()
# Exact SHM fingerprint in the reviewed baseline and reproduced clean fixture.
# An unknown/different SHM is deliberately outside this one transition rule.
CLEAN_FOUNDER_SHM_SHA256 = 'fd4c9fda9cd3f9ae7c962b0ddf37232294d55580e1aa165aa06129b8549389eb'


class PreservationMismatch(RuntimeError):
    def __init__(self, phase, changes):
        self.report = {'status': 'PRESERVATION_REFUSED', 'phase': phase, 'changes': changes}
        super().__init__('Preservation mismatch: ' + phase + '; no stop/start permitted.')


def file_digest(path):
    """Hash only explicit non-secret guard files; detect replacement mid-read."""
    path = Path(path)
    if path.name not in FILES:
        raise PermissionError('Only explicit preservation files may be fingerprinted.')
    def identity(value):
        return value.st_dev, value.st_ino, value.st_size, value.st_mtime_ns
    try:
        before = path.lstat()
    except FileNotFoundError:
        return None
    def refuse(reason):
        raise PreservationMismatch('file-snapshot', [{'file': path.name, 'reason': reason}])
    if not stat.S_ISREG(before.st_mode) or path.is_symlink() or path.is_junction():
        refuse('not-a-regular-unredirected-file')
    result = hashlib.sha256()
    try:
        with path.open('rb') as stream:
            if identity(os.fstat(stream.fileno())) != identity(before):
                refuse('identity-changed-before-read')
            for block in iter(lambda: stream.read(65536), b''):
                result.update(block)
            if identity(os.fstat(stream.fileno())) != identity(before):
                refuse('file-changed-during-read')
        if identity(path.lstat()) != identity(before):
            refuse('file-replaced-or-changed-after-read')
    except FileNotFoundError:
        refuse('file-disappeared-during-read')
    return result.hexdigest()


def assert_preserved(expected, actual, phase):
    if set(expected) != FILES or set(actual) != FILES:
        raise PreservationMismatch(phase, [{'state': 'preservation-file-set', 'reason': 'unexpected-file-set'}])
    changes = [{'file': name, 'before_sha256': expected[name], 'after_sha256': actual[name]}
        for name in sorted(FILES) if expected[name] != actual[name]]
    if changes:
        raise PreservationMismatch(phase, changes)


def assert_baseline_preserved(expected, actual):
    """Accept only the evidenced clean removal of BOTH founder-test sidecars.

    Caller holds the existing file pins, then must verify the immutable owner
    checkpoint. Every subsequent in-window comparison remains byte-strict.
    Return metadata for explicit logging, never edit or normalize either map.
    """
    phase = 'baseline-before-checkpoint'
    if set(expected) != FILES or set(actual) != FILES:
        assert_preserved(expected, actual, phase)
    wal, shm = 'founder-test.sqlite3-wal', 'founder-test.sqlite3-shm'
    different = {name for name in FILES if expected[name] != actual[name]}
    def valid_sha(value):
        return isinstance(value, str) and len(value) == 64 and all(c in '0123456789abcdef' for c in value)
    persistent = {name + suffix for name in NAMES
        for suffix in ('.sqlite3', '-backup.sqlite3', '-access.json')} | {
            'research-fixture-policy-r1.json', 'research-fixture-ledger-r1.json'}
    known = all(value is None or valid_sha(value) for snapshot in (expected, actual) for value in snapshot.values())
    if (different == {wal, shm} and known
            and expected[wal] == EMPTY_SHA256 and expected[shm] == CLEAN_FOUNDER_SHM_SHA256
            and actual[wal] is None and actual[shm] is None
            and expected['founder-test.sqlite3-journal'] is None
            and all(valid_sha(expected[name]) for name in persistent)):
        return {'status': 'VERIFIED_EMPTY_SIDECAR_REMOVAL', 'phase': phase,
            'files': [wal, shm], 'reason': 'reviewed-empty-WAL-and-known-SHM-removed; all-other-checksums-identical'}
    assert_preserved(expected, actual, phase)
    return None


def assert_checkpoint(expected, actual, phase):
    # Field names only: never serialize a changed context or conversation text.
    allowed = {'owner', 'owner_count', 'manifest_sha256', 'conversation_id', 'turn_count',
        'attempt_id', 'request_bytes', 'request_sha256', 'pending'}
    if set(expected) != allowed or set(actual) != allowed:
        raise PreservationMismatch(phase, [{'state': 'checkpoint-field-set', 'reason': 'unexpected-field-set'}])
    changes = [{'state': name, 'reason': 'checkpoint-value-changed'}
        for name in sorted(allowed) if expected[name] != actual[name]]
    if changes:
        raise PreservationMismatch(phase, changes)


def assert_post_browser_preserved(expected, actual, *, expected_state, actual_state):
    """Specific final-check exception, never a relaxation of assert_preserved.

    The verifier supplies all four file identities and permission digests,
    effective privacy, the complete old/new control-file map, pinned code,
    exact running process and launch. Unchanged main bytes/identities preserve
    the previously verified SQLite checkpoint without opening SQLite again.
    Return a separate transition receipt; never mutate either input baseline.
    """
    phase = 'daily-after-browser'
    fields = {'owner_identities', 'permissions_sha256', 'privacy_sha256',
        'controls_sha256', 'runtime_identity', 'launch_sha256', 'code_sha256'}
    def valid_sha(value):
        return isinstance(value, str) and len(value) == 64 and all(c in '0123456789abcdef' for c in value)
    def valid(state):
        if not isinstance(state, dict) or set(state) != fields:
            return False
        if any(not valid_sha(state[k]) for k in ('privacy_sha256', 'controls_sha256', 'launch_sha256', 'code_sha256')):
            return False
        owners, permissions, runtime = state['owner_identities'], state['permissions_sha256'], state['runtime_identity']
        return (isinstance(owners, dict) and set(owners) == set(NAMES)
            and all(isinstance(v, list) and len(v) == 2 and all(isinstance(n, str) and n.isdigit() for n in v) for v in owners.values())
            and isinstance(permissions, dict) and set(permissions) == set(NAMES) and all(valid_sha(v) for v in permissions.values())
            and isinstance(runtime, dict) and set(runtime) == {'pid', 'created', 'image'}
            and type(runtime['pid']) is int and runtime['pid'] > 0
            and type(runtime['created']) is int and runtime['created'] > 0
            and isinstance(runtime['image'], str) and bool(runtime['image']))
    if not valid(expected_state) or not valid(actual_state):
        raise PreservationMismatch(phase, [{'state': 'final-verification-evidence', 'reason': 'missing-or-invalid-proof'}])
    changed = [{'state': k, 'reason': 'protected-state-changed'} for k in sorted(fields) if expected_state[k] != actual_state[k]]
    if changed:
        raise PreservationMismatch(phase, changed)
    # Reuse the exact empty-WAL/known-SHM/both-absent/all-other-files-identical
    # predicate. Generic comparisons and the original baseline stay unchanged.
    transition = assert_baseline_preserved(expected, actual)
    return {**transition, 'phase': phase} if transition is not None else None


@contextmanager
def immutable_owner_reads(folder):
    """Use existing owner APIs with an additional guard-only read boundary.

    Native getters otherwise call connect() with its default writable mode.
    Even ordinary SQLite mode=ro can create WAL/SHM. Immutable reads are allowed
    here only while the existing Windows pin proves there is no nonempty WAL
    or journal and denies new writers. Keep every owner permission unchanged,
    but give these inspection connections an empty write authorizer.
    """
    from src import owner_database as owners
    folder = Path(folder)

    @contextmanager
    def connect(database, *, readonly=False):
        path = database.path
        if path.parent != folder or path.name not in {name + '.sqlite3' for name in NAMES}:
            raise PermissionError('Checkpoint reads must use an exact isolated owner path.')
        if owners.identity(path) != database._identity:
            raise PreservationMismatch('immutable-checkpoint', [{'file': path.name, 'reason': 'owner-identity-changed'}])
        try:
            pin = owners._ReadOnlyOwnerPin(path)
        except RuntimeError:
            raise PreservationMismatch('immutable-checkpoint', [
                {'file': path.name, 'reason': 'read-pin-unavailable-or-nonempty-journal'}]) from None
        try:
            with closing(owners.sqlite3.connect(path.as_uri() + '?mode=ro&immutable=1', uri=True, timeout=5)) as con:
                con.row_factory = owners.sqlite3.Row
                con.execute('PRAGMA foreign_keys=ON')
                con.set_authorizer(owners.write_authorizer(frozenset()))
                try:
                    pin.check()
                except RuntimeError:
                    raise PreservationMismatch('immutable-checkpoint', [
                        {'file': path.name, 'reason': 'pinned-source-metadata-changed'}]) from None
                with con:
                    yield con
                try:
                    pin.check()
                except RuntimeError:
                    raise PreservationMismatch('immutable-checkpoint', [
                        {'file': path.name, 'reason': 'pinned-source-metadata-changed'}]) from None
        finally:
            pin.close()

    # Only in the standalone operator process; never installed in a server.
    with patch.object(owners.ApprovedOwnerDatabase, 'connect', connect):
        yield
