"""Offline, single-use 8023 vault transition. No server or OAuth entry point."""

import hashlib
import json
import math
import os
import re
import stat
import sys
from contextlib import ExitStack, contextmanager
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
REVIEW_DIR = ROOT / '.test-tmp/notion-vault-rebind-20261107-r1'
PACKAGE = REVIEW_DIR / 'REVIEW.json'
FOLDER = ROOT / '.tmp/founder-onboarding-dcd0ae1b34484cf29ccd62f0df317727'
VAULT = 'notion-intelligence.dpapi'
BACKUP = 'notion-rebind-20261107-r1.previous.dpapi'
CANDIDATE = 'notion-rebind-20261107-r1.next.dpapi'
RESTORE = 'notion-rebind-20261107-r1.restore.dpapi'
ATTEMPT = 'notion-rebind-20261107-r1.attempt.json'
JOURNAL = 'notion-rebind-20261107-r1.journal.json'
LOCK = 'notion-rebind-20261107-r1.lock'
STARTUP = 'writing-system-20261107-r1.startup-attempt.json'
MAX_VAULT = 65536


class Refused(RuntimeError):
    pass


def require(condition, message):
    if not condition:
        raise Refused(message)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode('utf8')


def digest(value):
    return sha(canonical(value))


def parse(raw):
    def unique(pairs):
        result = {}
        for key, value in pairs:
            require(key not in result, 'Duplicate field refused.')
            result[key] = value
        return result

    def invalid(_):
        raise Refused('Invalid JSON constant.')

    return json.loads(raw.decode('utf8'), object_pairs_hook=unique, parse_constant=invalid)


def unredirected(path):
    require(path.is_absolute() and all(not p.is_symlink() and not p.is_junction()
        and p.resolve() == p for p in (path, *path.parents)), 'Redirected path refused.')
    return path


def identity(info):
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_nlink


def regular(path):
    info = unredirected(path).lstat()
    require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1, 'Nonregular or hard-linked file refused.')
    return info


def fingerprint(path):
    before = regular(path)
    with path.open('rb') as stream:
        require(identity(os.fstat(stream.fileno())) == identity(before), 'File changed before read.')
        checksum = hashlib.file_digest(stream, 'sha256').hexdigest()
        require(identity(os.fstat(stream.fileno())) == identity(before), 'File changed during read.')
    require(identity(regular(path)) == identity(before), 'File changed after read.')
    return {'sha256': checksum, 'identity': [str(before.st_dev), str(before.st_ino)]}


def read_small(path, limit):
    before = regular(path)
    require(0 < before.st_size <= limit, 'File size outside reviewed bound.')
    with path.open('rb') as stream:
        require(identity(os.fstat(stream.fileno())) == identity(before), 'File changed before read.')
        value = stream.read(limit + 1)
        require(identity(os.fstat(stream.fileno())) == identity(before), 'File changed during read.')
    require(len(value) == before.st_size and identity(regular(path)) == identity(before), 'File changed after read.')
    return value


def private_file_acl(sddl, sid, *, inherited=False):
    # Existing CredentialStore.save may inherit the protected directory's two
    # ACEs. New files receive an explicit protected DACL at exclusive creation.
    flags = ('', 'ID') if inherited else ('',)
    prefixes = ('D:', 'D:AI', 'D:ARAI', 'D:P', 'D:PAI') if inherited else ('D:P',)
    prefix = sddl.split('(', 1)[0]
    rules = re.findall(r'\(A;([^;]*);FA;;;([^;)]+)\)', sddl)
    return (prefix in prefixes and len(rules) == 2 and {principal for _, principal in rules} == {sid, 'SY'}
        and all(flag in flags for flag, _ in rules)
        and sddl == prefix + ''.join(f'(A;{flag};FA;;;{principal})' for flag, principal in rules))


class WindowsFiles:
    def __init__(self, folder, sid, windows):
        self.folder, self.sid, self.windows = folder, sid, windows

    def path(self, name):
        require(name in {VAULT, BACKUP, CANDIDATE, RESTORE, ATTEMPT, JOURNAL, LOCK}, 'Unexpected operator path.')
        return self.folder / name

    def exists(self, name):
        return os.path.lexists(self.path(name))

    def verify(self, name):
        path = self.path(name)
        regular(path)
        require(private_file_acl(self.windows.sddl(path), self.sid, inherited=name == VAULT),
            'Vault or transaction file ACL is not private.')
        return path

    def read(self, name):
        value = read_small(self.verify(name), MAX_VAULT)
        self.verify(name)
        return value

    def create(self, name, value):
        path = unredirected(self.path(name))
        self.windows.write_new(path, bytearray(value), self.sid)
        require(self.read(name) == value, 'Durable file verification failed.')

    def replace_vault(self, name):
        import ctypes
        require(name in {CANDIDATE, RESTORE}, 'Unexpected replacement file.')
        source, target = self.verify(name), self.verify(VAULT)
        move = self.windows.kernel.MoveFileExW
        move.argtypes = [ctypes.c_wchar_p, ctypes.c_wchar_p, ctypes.c_uint32]
        move.restype = ctypes.c_int
        require(move(str(source), str(target), 0x1 | 0x8), 'Atomic vault replacement failed.')
        require(private_file_acl(self.windows.sddl(self.verify(VAULT)), self.sid),
            'Replacement DACL did not remain protected.')

    @contextmanager
    def locked(self):
        import msvcrt
        if not self.exists(LOCK):
            self.create(LOCK, b'1')
        with self.verify(LOCK).open('r+b') as stream:
            msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
            try:
                yield
            finally:
                stream.seek(0)
                msvcrt.locking(stream.fileno(), msvcrt.LK_UNLCK, 1)


def reseal(original, old_binding, new_binding, protect):
    # Keep all decrypted material local to this call. No exception details are
    # emitted by the CLI, including JSON/DPAPI failures.
    value = parse(protect(original, decrypt=True))
    require(isinstance(value, dict) and set(value) == {'binding', 'access_token', 'refresh_token', 'client_id', 'expires_at'},
        'Unexpected vault payload schema.')
    require(value['binding'] == old_binding and old_binding != new_binding, 'Old vault binding does not match.')
    require(all(isinstance(value[k], str) and value[k] for k in ('access_token', 'client_id'))
        and (value['refresh_token'] is None or isinstance(value['refresh_token'], str))
        and type(value['expires_at']) in (int, float) and math.isfinite(value['expires_at']) and value['expires_at'] > 0,
        'Invalid vault payload shape.')
    value['binding'] = new_binding
    ciphertext = protect(canonical(value))
    require(0 < len(ciphertext) <= MAX_VAULT and ciphertext != original, 'Invalid sealed replacement.')
    return ciphertext


def transition(action, files, guard, package_sha256, old_binding, new_binding, protect):
    """An interrupted apply is never retried. Recovery checks both exact ciphertexts."""
    require(action in {'apply', 'rollback'}, 'Unknown operation.')
    guard()
    marker = canonical({'package_sha256': package_sha256})
    with files.locked():
        guard()
        if action == 'apply':
            require(not any(files.exists(name) for name in (ATTEMPT, JOURNAL, BACKUP, CANDIDATE, RESTORE)),
                'A prior attempt or staged file exists. Apply cannot be repeated.')
            files.create(ATTEMPT, marker)
            original = files.read(VAULT)
            replacement = reseal(original, old_binding, new_binding, protect)
            files.create(BACKUP, original)
            files.create(CANDIDATE, replacement)
            files.create(JOURNAL, canonical({'package_sha256': package_sha256,
                'previous_sha256': sha(original), 'next_sha256': sha(replacement)}))
            guard()
            require(files.read(VAULT) == original and files.read(CANDIDATE) == replacement
                and files.read(BACKUP) == original, 'Staged or live ciphertext changed.')
            files.replace_vault(CANDIDATE)
            require(files.read(VAULT) == replacement, 'Replacement readback failed.')
            guard()
            return 'rebound'

        require(files.exists(ATTEMPT) and files.read(ATTEMPT) == marker and files.exists(JOURNAL),
            'No complete journal. This operator could not have replaced the vault before journaling.')
        journal = parse(files.read(JOURNAL))
        require(set(journal) == {'package_sha256', 'previous_sha256', 'next_sha256'}
            and journal['package_sha256'] == package_sha256
            and all(re.fullmatch(r'[0-9a-f]{64}', journal[k]) for k in ('previous_sha256', 'next_sha256'))
            and journal['previous_sha256'] != journal['next_sha256'], 'Invalid transaction journal.')
        original = files.read(BACKUP)
        require(sha(original) == journal['previous_sha256'], 'Encrypted rollback copy changed.')
        live_hash = sha(files.read(VAULT))
        if live_hash == journal['previous_sha256']:
            return 'original-already-installed'
        require(live_hash == journal['next_sha256'], 'Vault changed after rebind. Rollback refused.')
        if not files.exists(RESTORE):
            files.create(RESTORE, original)
        guard()
        require(sha(files.read(VAULT)) == live_hash and files.read(RESTORE) == original,
            'Vault or restore candidate changed.')
        files.replace_vault(RESTORE)
        require(files.read(VAULT) == original, 'Rollback readback failed.')
        guard()
        return 'rolled-back'


def verify_reviews(package, old, new, snapshot, *, clock, page_kinds):
    """Verify the exact deployment and grant records before any credential I/O."""
    from tools.founder_onboarding.intelligence_sync import SyncScope, instant

    require(digest(old) == package['old_deployment_sha256'] and digest(new) == package['new_deployment_sha256'],
        'Deployment digest mismatch.')
    require(new == {**old, 'code_dependencies': package['notion_code_pins']} and new != old,
        'Successor changes fields beyond reviewed code pins.')
    grant = snapshot['notion_permission']
    scope = SyncScope(grant['scope'], approved_sha256=grant['sha256'], clock=clock).require(package['owner'])
    require(grant['sha256'] == snapshot['scope_sha256'] == package['grant_sha256']
        and scope['revision'] == package['grant_revision'] and scope['expires_at'] == package['grant_expires_at']
        and scope['workspace_id'] == package['workspace_id'] and grant['purpose'] == old['purpose']
        and snapshot['owner'] == old['owner'] == package['owner']
        and snapshot['notion_connection_state'] == 'connected' and snapshot['revision'] == package['cache_revision'],
        'Saved owner, grant, workspace or cache changed.')
    require({p['id']: p['kind'] for p in scope['pages']} == page_kinds
        and set(old['pages']) == set(page_kinds) == set(snapshot['sources'])
        and scope['max_age_seconds'] == 300 and scope['max_page_bytes'] == 524288
        and clock() < instant(scope['expires_at']) <= instant(old['expires_at']), 'Notion scope or lifetime mismatch.')
    for page_id, expected in package['sources'].items():
        source = snapshot['sources'][page_id]
        require(source['status'] == 'fresh' and {k: source[k] for k in expected} == expected,
            'Approved source revision or hash changed.')
    require(set(package['sources']) == set(page_kinds), 'Incomplete approved source inventory.')
    common = {'owner': old['owner'], 'purpose': old['purpose'], 'permission': grant['sha256']}
    return tuple(digest({**common, 'deployment': deployment}) for deployment in
        (package['old_deployment_sha256'], package['new_deployment_sha256']))


def verify_pins(root, pins):
    for name, expected in pins.items():
        path = root / name
        require(path.is_relative_to(root) and '..' not in Path(name).parts
            and path.suffix in {'.py', '.js', '.json', '.css', '.html'}
            and fingerprint(path)['sha256'] == expected, 'Reviewed file pin mismatch.')


def rollback_pin_delta(old_notion_pins, old_startup_pins, current_pins):
    require(all(old_notion_pins[name] == old_startup_pins[name]
        for name in old_notion_pins.keys() & old_startup_pins.keys()), 'Prior reviews disagree on code pins.')
    old_pins = {**old_startup_pins, **old_notion_pins}
    return {name: checksum for name, checksum in old_pins.items() if current_pins.get(name) != checksum}


@contextmanager
def pin_protected(folder, names, windows):
    """Hold existing files open for read and deny write/delete through the swap."""
    import ctypes
    create = windows.kernel.CreateFileW
    create.argtypes = [ctypes.c_wchar_p, ctypes.c_uint32, ctypes.c_uint32,
        ctypes.c_void_p, ctypes.c_uint32, ctypes.c_uint32, ctypes.c_void_p]
    create.restype = ctypes.c_void_p
    with ExitStack() as stack:
        for name in sorted(names):
            path = folder / name
            require(path.is_relative_to(folder) and '..' not in Path(name).parts, 'Unexpected protected path.')
            regular(path)
            handle = create(str(path), 0x80000000, 1, None, 3, 0x80, None)
            require(handle not in (None, ctypes.c_void_p(-1).value), 'Protected file is busy.')
            stack.callback(windows.kernel.CloseHandle, handle)
        yield


def require_idle(process):
    from tools import service_identity as service
    service.PORT = 8023
    api = service.WindowsMetadata()
    require(not (api.table(2) or api.table(23)), '8023 still has a listener.')
    try:
        with api.process(process['pid']) as handle:
            require(api.kernel.WaitForSingleObject(handle, 0) == 0, 'The recorded process or reused PID is still active.')
    except service.IdentityError as error:
        require(error.stage == 'process_open' and error.winerror == 87, 'Cannot establish that the recorded process exited.')


class LiveReview:
    def __init__(self, package, approved):
        from tools.founder_onboarding import daily_marketing, notion_connection
        from tools.founder_onboarding.install_evaluation_key import Windows, check_acl
        from tools.founder_onboarding.runtime import private_directory
        from src.private_storage import code_hashes

        self.package, self.approved, self.notion, self.daily = package, approved, notion_connection, daily_marketing
        self.code_hashes, self.private_directory, self.check_acl = code_hashes, private_directory, check_acl
        self.windows = Windows()
        self.sid = check_acl(self.windows.sddl(private_directory(FOLDER.parent, resume=FOLDER)))
        require(self.sid == package['windows_owner_sid'], 'Current Windows account differs from the approved owner.')

    def guard(self):
        p = self.package
        require(digest(parse(read_small(PACKAGE, 262144))) == self.approved, 'Approved package changed.')
        require_idle(p['process'])
        self.private_directory(FOLDER.parent, resume=FOLDER)
        require(self.check_acl(self.windows.sddl(FOLDER)) == self.sid, 'Preview ACL changed.')
        require(not os.path.lexists(FOLDER / STARTUP), 'A successor startup was attempted. Offline rebind or rollback refused.')
        self.notion.private_cache(FOLDER, FOLDER / 'notion-intelligence-cache')
        require(not os.path.lexists(FOLDER / 'notion-intelligence-cache/publish.lock'), 'Notion cache publication is pending.')
        verify_pins(ROOT, p['reviewed_files'])
        require(self.daily.dependency_hashes() == p['daily_code_pins']
            and self.notion.dependency_hashes() == p['notion_code_pins'], 'Reviewed startup pins changed.')
        require(digest(self.code_hashes()) == p['old_deployment']['production_code_map_sha256'], 'Shared production pins changed.')
        self.notion.NotionDeployment(p['new_deployment'], FOLDER,
            approved_sha256=p['new_deployment_sha256']).active()
        launch = parse(read_small(FOLDER / 'restore-preview-20261107-r1.launch.json', 65536))
        require(launch['identity'] == p['process'] and digest(launch) == p['launch_sha256'], 'Recorded prior launch changed.')
        argv = launch['argv']
        old_path = FOLDER / 'notion-intelligence-20261107-ui-r1.review.json'
        require(argv[argv.index('--notion-intelligence-review') + 1] == str(old_path)
            and argv[argv.index('--approve-notion-intelligence') + 1] == p['old_deployment_sha256']
            and '--paid-ai-disabled-review' in argv and '--approve-paid-ai-disabled' in argv,
            'Recorded launch does not select the reviewed controls.')
        old = parse(read_small(old_path, 65536))
        require(old == p['old_deployment'], 'Installed Notion review changed.')
        old_startup = parse(read_small(FOLDER / 'paid-ai-disabled-20261107-r1.review.json', 65536))
        require(argv[argv.index('--paid-ai-disabled-review') + 1] == str(FOLDER / 'paid-ai-disabled-20261107-r1.review.json')
            and digest(old_startup) == argv[argv.index('--approve-paid-ai-disabled') + 1]
            and old_startup['mode'] == 'preview-startup-paid-ai-disabled', 'Prior disabled-startup review changed.')
        new_startup = {**old_startup, 'code_dependencies': p['daily_code_pins']}
        require(new_startup == p['new_disabled_startup']
            and digest(new_startup) == p['new_disabled_startup_sha256'], 'Successor startup review changed.')
        expected_rollback = rollback_pin_delta(old['code_dependencies'], old_startup['code_dependencies'],
            {**p['daily_code_pins'], **p['notion_code_pins']})
        require(bool(expected_rollback) and expected_rollback == p['rollback_files'], 'Exact prior code is required for rollback.')
        verify_pins(REVIEW_DIR / 'rollback-code', p['rollback_files'])
        require(set(p['protected']) == protected_names(), 'Protected file inventory changed.')
        for name, expected in p['protected'].items():
            path = unredirected(FOLDER / name)
            require(fingerprint(path) == expected['file'] and self.windows.sddl(path) == expected['acl'],
                'Protected file, identity or ACL changed.')
        cache = FOLDER / 'notion-intelligence-cache'
        pointer = parse(read_small(cache / 'head.json', 4096))
        require(re.fullmatch(r'r[1-9][0-9]*-[0-9a-f]{32}\.json', pointer['snapshot']), 'Invalid cache head.')
        snapshot = parse(read_small(cache / pointer['snapshot'], 2097152))
        require(digest(snapshot) == pointer['sha256'] == p['cache_sha256'], 'Notion cache changed.')
        return verify_reviews(p, old, p['new_deployment'], snapshot, clock=lambda: datetime.now(timezone.utc),
            page_kinds={self.notion.page_id(i): kind for i, _, kind in self.notion.PAGES})


def protected_names():
    """The reviewed noncredential inventory, including SQLite sidecars."""
    names = {path.name for path in FOLDER.iterdir() if (
        path.suffix in {'.sqlite3', '.json', '.md', '.lock'} or '.sqlite3-' in path.name)
        and path.name not in {ATTEMPT, JOURNAL, LOCK} and path.is_file()}
    cache = FOLDER / 'notion-intelligence-cache'
    names.update(path.relative_to(FOLDER).as_posix() for path in cache.glob('*.json'))
    return names


def offline(event, args):
    if event.startswith(('socket.', 'subprocess.', 'sqlite3.')) or event in {'os.system', 'os.startfile'}:
        raise Refused('Network, subprocess and database operations are refused.')
    if event == 'open' and isinstance(args[0], (str, bytes, os.PathLike)):
        path = Path(os.fsdecode(args[0])).absolute()
        if path.suffix.lower() in {'.dpapi', '.key'}:
            require(path in {FOLDER / name for name in (VAULT, BACKUP, CANDIDATE, RESTORE)}, 'Unapproved credential path.')


def main():
    args = sys.argv[1:]
    if (len(args) != 3 or args[0] not in {'apply', 'rollback'} or args[1] != '--approve-package'
            or not re.fullmatch(r'[0-9a-f]{64}', args[2])):
        print('Expected apply or rollback with --approve-package and an approved SHA-256.')
        return 2
    action, _, approved = args
    sys.path.insert(0, str(ROOT))
    sys.dont_write_bytecode = True
    sys.addaudithook(offline)
    stage = 'package'
    try:
        package = parse(read_small(PACKAGE, 262144))
        require(digest(package) == approved and package['version'] == 1
            and package['folder'] == str(FOLDER) and package['owner'] == 'founder-test', 'Exact approved package is required.')
        verify_pins(ROOT, package['operator_files'])
        stage = 'preflight'
        review = LiveReview(package, approved)
        old_binding, new_binding = review.guard()
        from src.notion_context import protect
        stage = 'transaction'
        with pin_protected(FOLDER, package['protected'], review.windows):
            status = transition(action, WindowsFiles(FOLDER, review.sid, review.windows), review.guard,
                approved, old_binding, new_binding, protect)
        print(json.dumps({'status': status, 'port': 8023, 'restart': False}))
        return 0
    except (Exception, KeyboardInterrupt):
        print(json.dumps({'status': 'refused-or-interrupted', 'stage': stage, 'inspect_journal': stage == 'transaction'}))
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
