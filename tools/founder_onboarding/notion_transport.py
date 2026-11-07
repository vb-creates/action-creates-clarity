"""8023-only Notion OAuth/egress adaptation; no provider action at import.

Reuse the existing fixed-host MCP/token/DPAPI implementation. Do not change the
8012 adapter's callback, credential storage, tool access or production code pins.
"""
import base64
import contextvars
import hashlib
import secrets
import time
from contextlib import contextmanager
from urllib.parse import parse_qs, urlencode

from src.notion_context import CredentialStore, NotionMCP, Unavailable, ENDPOINT
from src.notion_context import page_id

CALLBACK_PATH = '/api/founder-intelligence/notion/callback'
CALLBACK = 'http://127.0.0.1:8023' + CALLBACK_PATH
PERMIT = contextvars.ContextVar('founder_notion_foreground', default=None)


class DeferredNotionEgress:
    """Isolation is installed before owners/connection are loaded; deny until bound."""
    def __init__(self):
        self.target = None

    def permits_dns(self, host, port):
        return bool(self.target and self.target.permits_dns(host, port))

    def resolved(self, results):
        if self.target is None:
            raise PermissionError('No authorized Notion connection.')
        self.target.resolved(results)

    def permits_connect(self, address):
        return bool(self.target and self.target.permits_connect(address))

    def permits_vault(self, path):
        return bool(self.target and self.target.permits_vault(path))


class NotionEgress:
    def __init__(self, deployment, vault, authorize, *, clock=time.monotonic):
        self.deployment, self.vault, self.authorize, self.clock = deployment, vault, authorize, clock

    @contextmanager
    def action(self, purpose):
        if purpose not in {'connect', 'callback', 'refresh'}:
            raise PermissionError('Only explicit foreground Notion actions are supported.')
        self.deployment.active()
        self.authorize()
        value = {'egress': self, 'purpose': purpose, 'deadline': self.clock() + 45,
            'addresses': set(), 'connections': 0}
        token = PERMIT.set(value)
        try:
            yield
        finally:
            PERMIT.reset(token)

    def current(self):
        value = PERMIT.get()
        if not value or value['egress'] is not self or self.clock() >= value['deadline']:
            return None
        self.deployment.active()
        self.authorize()
        return value

    def permits_dns(self, host, port):
        value = self.current()
        return bool(value and host == 'mcp.notion.com' and port == 443 and value['connections'] < 32)

    def resolved(self, results):
        value = self.current()
        if value is None:
            raise PermissionError('No foreground Notion resolver fence.')
        value['addresses'].update(row[4][0] for row in results if row[4][1] == 443)

    def permits_connect(self, address):
        value = self.current()
        if (not value or len(address) < 2 or address[0] not in value['addresses']
                or address[1] != 443 or value['connections'] >= 32):
            return False
        value['connections'] += 1
        return True

    def permits_vault(self, path):
        value = self.current()
        return bool(value and value['purpose'] in {'callback', 'refresh'} and path == self.vault)


class PreviewCredentialStore(CredentialStore):
    """Dedicated DPAPI vault inside the already-protected isolated preview.

    The production store deliberately rejects repository paths. This preview
    subclass instead requires the separately approved private preview directory
    and exact fenced filename. It reuses encrypted load/save, never other keys.
    """
    def __init__(self, folder, binding, egress, privacy_check):
        self.path, self.binding = folder / 'notion-intelligence.dpapi', binding
        self.egress, self.privacy_check = egress, privacy_check

    def require(self):
        self.privacy_check(self.path.parent)
        if self.path.is_symlink() or self.path.is_junction() or not self.egress.permits_vault(self.path):
            raise Unavailable('foreground_vault_permission_required')

    def load(self):
        self.require()
        return super().load()

    def save(self, value):
        self.require()
        return super().save(value)


class PreviewNotionMCP(NotionMCP):
    """Preview PKCE entry points; existing RPC, TLS, token and tool gates reused."""
    def __init__(self, store, *, allowed_pages, **options):
        super().__init__(store, **options)
        self.allowed_pages = {page_id(p) for p in allowed_pages}

    def call(self, name, arguments):
        if name not in {'get_self', 'get_tool_access', 'fetch'}:
            raise Unavailable('write_search_or_unapproved_tool_refused')
        if name == 'fetch':
            if (set(arguments) != {'id'} or page_id(arguments['id']) not in self.allowed_pages):
                raise Unavailable('page_outside_exact_allowlist')
            arguments = {'id': page_id(arguments['id'])}
        elif arguments != {}:
            raise Unavailable('unexpected_metadata_arguments')
        return super().call(name, arguments)

    def sign_in(self):
        value = self._json('/register', {'client_name': 'ACC Founder Intelligence — 8023',
            'redirect_uris': [CALLBACK], 'grant_types': ['authorization_code', 'refresh_token'],
            'response_types': ['code'], 'token_endpoint_auth_method': 'none'})
        client = value.get('client_id')
        if not isinstance(client, str) or not 1 <= len(client) <= 256:
            raise Unavailable('registration_failed')
        verifier, state = secrets.token_urlsafe(48), secrets.token_urlsafe(32)
        self.pending = {'client_id': client, 'verifier': verifier, 'state': state, 'created': self.clock()}
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b'=').decode()
        return {'auth_url': 'https://mcp.notion.com/authorize?' + urlencode({
            'response_type': 'code', 'client_id': client, 'redirect_uri': CALLBACK,
            'state': state, 'code_challenge': challenge, 'code_challenge_method': 'S256',
            'resource': ENDPOINT, 'scope': 'default'})}

    def callback(self, query):
        pending, self.pending = self.pending, None
        fields = parse_qs(query, keep_blank_values=True)
        if (not pending or not 0 <= self.clock() - pending['created'] <= 600
                or set(fields) - {'state', 'code', 'iss'} or any(len(v) != 1 for v in fields.values())
                or not secrets.compare_digest(fields.get('state', [''])[0], pending['state'])
                or not fields.get('code', [''])[0] or len(fields['code'][0]) > 4096
                or fields.get('iss', ['https://mcp.notion.com'])[0] != 'https://mcp.notion.com'):
            raise Unavailable('invalid_or_expired_sign_in')
        value = self._token({'grant_type': 'authorization_code', 'code': fields['code'][0],
            'client_id': pending['client_id'], 'code_verifier': pending['verifier'],
            'redirect_uri': CALLBACK, 'resource': ENDPOINT})
        self.store.save({**value, 'client_id': pending['client_id']})
        self.session, self.tools = None, {}
        return {'connected': True}
