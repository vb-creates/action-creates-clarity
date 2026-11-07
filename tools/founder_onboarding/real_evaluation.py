"""One frozen, separately approved 8023 evaluation. Nothing activates at import."""
import contextvars
import copy
import ctypes
import hashlib
import os
import re
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

from src.native_ai import Policy, AllowanceLedger, canonical, stamp, path_only
from .advisory_transport import provider_transport
from src.owner_config import digest, load_json
from src.private_storage import code_hashes
from .conversation_ai import ResearchConversationAI
from .growth import Context, JourneyMarketing
from .install_evaluation_key import Windows, check_acl, FILENAME

ROOT = Path(__file__).resolve().parents[2]
REQUEST_SHA256 = 'bbe1e5cb0ef4955a95feef0c6e25ea18c6da9a42d91eda48c302c970324b30bb'
REQUEST_BYTES = 16629
REVIEW_NAME = 'real-advisory-20261105-r3.runtime-review.json'
REQUEST_NAME = 'real-advisory-20261105-r1.request.json'
LEDGER_NAME = 'real-advisory-20261105-r3.allowance.json'
PRICING_REVISION = '2026-11-05.r1'
PRICING_EXPIRY = datetime(2026, 11, 5, 18, 29, tzinfo=timezone.utc)
DEPENDENCIES = ('src/native_ai.py', 'src/static/native-brain-dump.js',
    'tools/founder_onboarding/real_evaluation.py', 'tools/founder_onboarding/runtime.py',
    'tools/founder_onboarding/conversation_ai.py', 'tools/founder_onboarding/install_evaluation_key.py',
    'tools/founder_onboarding/static/compact-today.js', 'tools/founder_onboarding/static/conversation-request.js',
    'tools/founder_onboarding/advisory_transport.py', 'tools/founder_onboarding/evaluation_ui.py',
    'tools/founder_onboarding/r2_evaluation.py', 'tools/founder_onboarding/writing_evaluation.py',
    'tools/founder_onboarding/source_context.py','tools/founder_onboarding/growth.py',
    'tools/founder_onboarding/static/source-context.js')
PERMIT = contextvars.ContextVar('acc_single_evaluation_egress', default=None)
KEY_READ = contextvars.ContextVar('acc_single_evaluation_key_read', default=None)


def dependency_hashes():
    # Exact code list only. Never accepts a credential path or hashes its contents.
    return {name: hashlib.sha256((ROOT / name).read_bytes()).hexdigest() for name in DEPENDENCIES}


def key_metadata(folder):
    from .runtime import private_directory
    private_directory(ROOT / '.tmp', resume=folder)
    path = path_only(str(folder / FILENAME))
    windows = Windows()
    sid = check_acl(windows.sddl(folder))
    if not path.is_file() or check_acl(windows.sddl(path), file=True) != sid:
        raise PermissionError('The dedicated evaluation credential privacy is invalid.')
    stat = path.stat()
    if not 40 <= stat.st_size <= 1000:
        raise PermissionError('The dedicated evaluation credential metadata is invalid.')
    return {'identity': [str(stat.st_dev), str(stat.st_ino)], 'mtime_ns': stat.st_mtime_ns, 'size': stat.st_size}


class EvaluationPolicy(Policy):
    """Isolated versioned pricing contract; production Policy.active is unchanged."""
    def __init__(self, record, folder, *, approval_sha256=None):
        expected = {'version', 'enabled', 'pricing_revision', 'policy', 'request_sha256', 'request_bytes',
            'ticket', 'key_metadata', 'source_identity', 'receipt_file_sha256', 'code_dependencies', 'production_code_map_sha256'}
        if not isinstance(record, dict) or set(record) != expected or type(record['version']) is not int or record['version'] != 1 or type(record['enabled']) is not bool:
            raise ValueError('Use the exact versioned evaluation review contract.')
        self.record = copy.deepcopy(record)
        self.folder = path_only(str(folder))
        if self.folder.parent != ROOT / '.tmp' or not re.fullmatch(r'founder-onboarding-[0-9a-f]{32}', self.folder.name):
            raise PermissionError('Evaluation controls must stay in the isolated founder-preview folder.')
        self.review_sha256 = digest(record)
        self.armed = approval_sha256 is not None
        if self.armed and (approval_sha256 != self.review_sha256 or record['enabled'] is not True):
            raise PermissionError('Explicit approval of this enabled review digest is required.')
        if record['pricing_revision'] != PRICING_REVISION or record['request_sha256'] != REQUEST_SHA256 or record['request_bytes'] != REQUEST_BYTES:
            raise PermissionError('Only the frozen founder request and reviewed pricing revision are supported.')
        super().__init__(record['policy'])
        limits = {'owners': ['founder-test'], 'max_attempts': 1, 'max_request_bytes': 32000,
            'max_output_tokens': 1200, 'max_total_estimate_usd': .20}
        if any(self.value[k] != v for k, v in limits.items()) or self.expiry > PRICING_EXPIRY:
            raise PermissionError('One attempt, the reviewed limits and nonrenewing pricing expiry are required.')
        if self.key_file != self.folder / FILENAME or self.ledger != self.folder / LEDGER_NAME:
            raise PermissionError('Legacy keys, other owners and reused allowances are excluded.')
        t = record['ticket']
        if (not isinstance(t, dict) or t.get('owner') != 'founder-test' or t.get('request_sha256') != REQUEST_SHA256
                or t.get('status') != 'prepared' or t.get('spent') is not False or not t.get('research_selection')):
            raise PermissionError('An exact existing pending response attempt is required.')

    def active(self):
        if not self.armed or stamp() >= min(self.expiry, getattr(self, 'pricing_expiry', PRICING_EXPIRY)):
            raise PermissionError('Real research evaluation is disabled or expired; no automatic renewal.')

    def terms(self):
        return {**super().terms(), 'pricing_valid_until': getattr(self, 'pricing_expiry', PRICING_EXPIRY).isoformat(),
            'pricing_revision': self.record['pricing_revision'], 'scope': 'one-frozen-founder-research-evaluation',
            'review_sha256': self.review_sha256, 'request_sha256': self.record['request_sha256'], 'request_bytes': self.record['request_bytes']}

    def bindings(self, owner=None):
        self.active()
        if dependency_hashes() != self.record['code_dependencies'] or digest(code_hashes()) != self.record['production_code_map_sha256']:
            raise PermissionError('Reviewed code changed; no automatic resealing.')
        receipt = self.folder / 'founder-test-access.json'
        if hashlib.sha256(receipt.read_bytes()).hexdigest() != self.record['receipt_file_sha256']:
            raise PermissionError('The selected owner receipt changed.')
        if key_metadata(self.folder) != self.record['key_metadata']:
            raise PermissionError('Dedicated credential identity/privacy changed; do not read it.')
        wire = (self.folder / getattr(self, 'request_name', REQUEST_NAME)).read_bytes()
        self.wire(wire)
        if owner is not None and (owner.id != 'founder-test' or owner.role != 'native'
                or 'native_write' not in owner.permissions or owner.db.path != self.folder / 'founder-test.sqlite3'
                or owner.db._identity != self.record['source_identity']):
            raise PermissionError('Evaluation is bound to this exact isolated native owner.')

    def wire(self, wire):
        if len(wire) != self.record['request_bytes'] or hashlib.sha256(wire).hexdigest() != self.record['request_sha256']:
            raise PermissionError('Exact frozen request changed; no replacement request permitted.')


class EvaluationEgress:
    """A single fixed-host TLS connection, only inside a spent/consented send."""
    def __init__(self, policy): self.policy = policy

    @contextmanager
    def scope(self):
        self.policy.bindings()
        if PERMIT.get() is not None: raise PermissionError('Nested evaluation sends are refused.')
        token = PERMIT.set({'policy': self.policy, 'addresses': set(), 'connected': False, 'key_read': False})
        try: yield
        finally: PERMIT.reset(token)

    def permits_dns(self, host, port):
        value = PERMIT.get()
        allowed = bool(value and value['policy'] is self.policy and host == 'api.openai.com' and port == 443 and not value['connected'])
        if allowed: self.policy.active()
        return allowed

    def resolved(self, results):
        value = PERMIT.get()
        if not value or value['policy'] is not self.policy: raise PermissionError('No consented evaluation transport.')
        value['addresses'].update(row[4][0] for row in results)

    def permits_connect(self, address):
        value = PERMIT.get()
        if (not value or value['policy'] is not self.policy or value['connected'] or len(address) < 2
                or address[0] not in value['addresses'] or address[1] != 443): return False
        self.policy.active()
        value['connected'] = True
        return True

    def permits_key_open(self, path):
        value = PERMIT.get()
        return bool(value and value['policy'] is self.policy and value['connected']
            and KEY_READ.get() is self.policy and path == self.policy.key_file)

    def read_key(self):
        # Called by the inherited locked send fence only, never startup/status.
        value = PERMIT.get()
        if not value or value['policy'] is not self.policy or not value['connected'] or value['key_read']:
            raise PermissionError('Credential read requires the exact consented send fence.')
        self.policy.bindings()
        value['key_read'] = True
        token = KEY_READ.set(self.policy)
        handle = None
        try:
            import msvcrt
            windows = Windows()
            windows.kernel.CreateFileW.argtypes = [ctypes.c_wchar_p, ctypes.c_uint32, ctypes.c_uint32,
                ctypes.c_void_p, ctypes.c_uint32, ctypes.c_uint32, ctypes.c_void_p]
            windows.kernel.CreateFileW.restype = ctypes.c_void_p
            handle = windows.kernel.CreateFileW(str(self.policy.key_file), 0x80000000, 1, None, 3, 0x80, None)
            if handle == ctypes.c_void_p(-1).value: handle = None; raise PermissionError
            fd = msvcrt.open_osfhandle(handle, os.O_RDONLY | os.O_BINARY)
            handle = None  # fd now owns the read-only, deny-write/delete handle.
            with os.fdopen(fd, 'rb') as stream:
                stat = os.fstat(stream.fileno())
                found = {'identity': [str(stat.st_dev), str(stat.st_ino)], 'mtime_ns': stat.st_mtime_ns, 'size': stat.st_size}
                if found != self.policy.record['key_metadata']: raise PermissionError
                raw = stream.read(1001)
                result = raw.decode('ascii')
                if not result.startswith('sk-') or len(raw) != found['size'] or any(c.isspace() for c in result):
                    raise PermissionError
                self.policy.bindings()
                return result
        except Exception:
            raise PermissionError('Dedicated credential could not be read safely; attempt remains spent.') from None
        finally:
            if handle is not None: Windows().kernel.CloseHandle(handle)
            KEY_READ.reset(token)


class FrozenEvaluation(ResearchConversationAI):
    def __init__(self, policy, ledger, *, journey, armed=False, transport=provider_transport, egress=None):
        if ledger is not None and digest(ledger.policy.terms()) != digest(policy.terms()):
            raise PermissionError('An allowance from another policy cannot be reused.')
        self.egress = egress or EvaluationEgress(policy)
        super().__init__(policy, ledger, journey=journey, fixture=False, real_armed=armed,
            transport=transport, key_reader=self.egress.read_key, network_scope=self.egress.scope)

    def matches(self, ticket, owner, cid, *, review_only=False):
        self.policy.bindings(owner)
        expected = self.policy.record['ticket']
        for key in ('id', 'owner', 'conversation_id', 'request_sha256', 'attempt_id', 'user_turn_id', 'review_epoch', 'research_selection'):
            if ticket.get(key) != expected.get(key): raise PermissionError('Ticket is outside the single approved request.')
        result = super().matches(ticket, owner, cid, review_only=review_only)
        self.policy.wire(result[2])
        return result

    def prepare(self, owner, cid, data):
        # Reopening may review the original pending turn; this evaluation can
        # never create another user turn or retry a failed attempt.
        self.require_owner(owner)
        if not isinstance(data, dict): raise ValueError('An exact prepared request is required.')
        core = {k: v for k, v in data.items() if k != 'research_selection'}
        expected = self.policy.record['ticket']
        if (data.get('research_selection') != expected['research_selection'] or digest(core) != expected['input_sha256']
                or data.get('client_request_id') != expected['id']):
            raise PermissionError('Only the original exact prepared message may be reviewed.')
        with self.ledger.locked() as state:
            self.ledger.check(state)
            ticket = dict(state['tickets'][expected['id']])
            if ticket['status'] != 'prepared' or ticket['spent']:
                raise BlockingIOError('The one evaluation attempt is already used, cancelled or interrupted.')
        return self.preview(owner, ticket)

    def status(self, owner, conversation_id=None):
        value = super().status(owner, conversation_id)
        value['billing'] = 'research_api_evaluation'  # Never subscription daily auto-send.
        return value


def prepare_allowance(policy, owner, journey):
    """Separate, explicitly approved operator step. Never called by startup."""
    policy.bindings(owner)
    if policy.ledger.exists() or policy.ledger.with_suffix('.lock').exists():
        raise PermissionError('Existing allowance/lock cannot be reset or replaced.')
    if policy.record['version'] in (2,3):
        from .r2_evaluation import R2Evaluation
        from .writing_evaluation import WritingEvaluation
        controller=WritingEvaluation if policy.record['version']==3 else R2Evaluation
        controller(policy, None, journey=journey).check_context(owner, policy.record['baseline']['conversation_id'], pending=False)
        AllowanceLedger.create(policy)
        return AllowanceLedger(policy)
    checker = FrozenEvaluation(policy, None, journey=journey)
    checker.matches(policy.record['ticket'], owner, policy.record['ticket']['conversation_id'])
    AllowanceLedger.create(policy)
    ledger = AllowanceLedger(policy)
    with ledger.locked() as state:
        ledger.check(state)
        state['tickets'][policy.record['ticket']['id']] = copy.deepcopy(policy.record['ticket'])
    return ledger


def load_review(folder, path, approval):
    path = path_only(str(path))
    from .writing_evaluation import WritingEvaluationPolicy, REVIEW_NAME as WRITING_REVIEW
    if path == folder / WRITING_REVIEW:
        policy = WritingEvaluationPolicy(load_json(path),folder,approval_sha256=approval)
        policy.bindings()
        return policy
    from .r2_evaluation import R2EvaluationPolicy, REVIEW_NAME as R2_REVIEW
    if path == folder / R2_REVIEW:
        policy = R2EvaluationPolicy(load_json(path), folder, approval_sha256=approval)
        policy.bindings()
        return policy
    if path != folder / REVIEW_NAME: raise PermissionError('Use the exact isolated versioned runtime review.')
    policy = EvaluationPolicy(load_json(path), folder, approval_sha256=approval)
    policy.bindings()
    return policy


def controller_for(registry, policy, egress):
    if registry.catalog()['manifest_sha256'] != policy.value['manifest_sha256']:
        raise PermissionError('Selected owner manifest changed.')
    owner = registry.owners['founder-test']
    policy.bindings(owner)
    ledger = AllowanceLedger(policy)  # Existing only: startup cannot create/replenish.
    if policy.record['version'] in (2,3):
        from .r2_evaluation import R2Evaluation
        from .writing_evaluation import WritingEvaluation
        with ledger.locked() as state:
            ledger.check(state)
            if len(state['tickets']) > 1 or any(t.get('owner') != owner.id or t.get('conversation_id') != policy.record['baseline']['conversation_id'] for t in state['tickets'].values()):
                raise PermissionError('The r2 allowance contains an unexpected ticket.')
        controller=WritingEvaluation if policy.record['version']==3 else R2Evaluation
        return controller(policy, ledger, journey=JourneyMarketing(owner, Context(owner)), armed=True, egress=egress)
    with ledger.locked() as state:
        if set(state['tickets']) != {policy.record['ticket']['id']}:
            raise PermissionError('The allowance must contain exactly its approved ticket.')
    return FrozenEvaluation(policy, ledger, journey=JourneyMarketing(owner, Context(owner)), armed=True, egress=egress)
