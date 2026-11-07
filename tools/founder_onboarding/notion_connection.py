"""Consent-controlled exact-page Notion connection for the existing founder preview.

Inert unless a separately reviewed deployment ceiling is explicitly loaded.
No startup/page-open OAuth, credential reads, synchronization or AI calls.
"""
import copy
import hashlib
import json
import re
import secrets
import threading
from datetime import timedelta
from pathlib import Path

from src.owner_config import digest, load_json
from src.private_storage import code_hashes
from src.notion_context import request, Unavailable, page_id
from .intelligence_sync import NotionSync, SyncScope, RevisionCache, NotionReader, now, instant
from .notion_transport import CALLBACK, NotionEgress, PreviewCredentialStore, PreviewNotionMCP

ROOT = Path(__file__).resolve().parents[2]
PAGES = (
    ('40e8dd86df1b81d8b08bd95943c6cbad', 'ACC Intelligence Playbook', 'research_registry'),
    ('4108dd86df1b81a9afaad3a0046f36c4', 'Active Writing Intelligence', 'method_cards'),
    ('40c8dd86df1b81f7a6ccdbff0ee283df', 'Approved Marketing & Relationship Decisions', 'product_decision'))
PAGE_IDS = {page_id(p[0]) for p in PAGES}
PURPOSE = 'founder_shared_intelligence_only'
SAFE_FAILURES = {'registration_failed', 'sign_in_required', 'wrong_workspace', 'required_read_tools_missing',
    'unsupported_protocol', 'invalid_or_expired_sign_in', 'connection_or_response', 'request_timeout',
    'access_denied', 'rate_limited', 'protocol_response', 'tool_unavailable'}
PINS = ('tools/founder_onboarding/notion_connection.py', 'tools/founder_onboarding/notion_transport.py',
    'tools/founder_onboarding/intelligence_sync.py', 'tools/founder_onboarding/intelligence.py',
    'tools/founder_onboarding/runtime.py', 'tools/founder_onboarding/daily_marketing.py',
    'tools/founder_onboarding/static/notion-intelligence.js', 'tools/founder_onboarding/static/source-context.js',
    'tools/founder_onboarding/knowledge/approved-applications-2026-11-06.json', 'src/notion_context.py')
PINS += ('tools/founder_onboarding/knowledge/approved-applications-2026-11-07.json',
    'tools/founder_onboarding/writing_system.py', 'tools/founder_onboarding/static/writing-system.js')


def dependency_hashes():
    return {name: hashlib.sha256((ROOT / name).read_bytes()).hexdigest() for name in PINS}


class NotionDeployment:
    """Operator ceiling permits future owner consent, not an issued source grant."""
    def __init__(self, value, folder, *, approved_sha256=None, clock=now):
        self.value, self.folder, self.clock = copy.deepcopy(value), Path(folder), clock
        fields = {'version', 'enabled', 'owner', 'manifest_sha256', 'callback', 'pages', 'purpose',
            'cache_directory', 'expires_at', 'code_dependencies', 'production_code_map_sha256'}
        if (set(value) != fields or type(value['version']) is not int or value['version'] != 1
                or type(value['enabled']) is not bool or value['owner'] != 'founder-test'
                or value['callback'] != CALLBACK or value['purpose'] != PURPOSE
                or len(value['pages']) != 3 or set(value['pages']) != PAGE_IDS
                or not re.fullmatch(r'[0-9a-f]{64}', value['manifest_sha256'])
                or self.folder.parent != ROOT / '.tmp'
                or not re.fullmatch(r'founder-onboarding-[0-9a-f]{32}', self.folder.name)
                or Path(value['cache_directory']) != self.folder / 'notion-intelligence-cache'
                or instant(value['expires_at']) > clock() + timedelta(days=7)):
            raise ValueError('Use the exact three-page, founder-only 8023 deployment review.')
        self.review_sha256 = digest(value)
        self.approved_sha256 = approved_sha256

    def active(self):
        if (not self.value['enabled'] or self.approved_sha256 != self.review_sha256
                or self.clock() >= instant(self.value['expires_at'])
                or dependency_hashes() != self.value['code_dependencies']
                or digest(code_hashes()) != self.value['production_code_map_sha256']):
            raise PermissionError('Notion connection is disabled, expired or its reviewed code changed.')


def private_cache(folder, path):
    """Existing privacy mechanisms; never create a folder or change an ACL."""
    from .runtime import private_directory
    from .install_evaluation_key import Windows, check_acl
    private_directory(ROOT / '.tmp', resume=folder)
    if path not in {folder, folder / 'notion-intelligence-cache'} or not path.is_dir():
        raise PermissionError('Prepare the exact protected cache directory separately.')
    if any(p.is_symlink() or p.is_junction() or p.resolve() != p.absolute() for p in (path, *path.parents)):
        raise PermissionError('Redirected Notion storage is refused.')
    check_acl(Windows().sddl(path))


class NotionConnection:
    def __init__(self, owner, deployment, *, cache=None, transport=request, privacy_check=None, clock=now):
        self.owner, self.deployment, self.clock = owner, deployment, clock
        self.folder = deployment.folder
        self.privacy_check = privacy_check or (lambda path: private_cache(self.folder, path))
        self.privacy_check(self.folder)
        self.cache = cache or RevisionCache(owner.id, Path(deployment.value['cache_directory']), privacy_check=self.privacy_check)
        self.lock, self.pending_browser, self.pending_auth, self.reviews = threading.RLock(), None, None, {}
        self.sync = NotionSync(owner.id, cache=self.cache, clock=clock)
        self.egress = NotionEgress(deployment, self.folder / 'notion-intelligence.dpapi', self.authorize)
        self.store = PreviewCredentialStore(self.folder, '', self.egress, self.privacy_check)
        self.client = PreviewNotionMCP(self.store, allowed_pages=PAGE_IDS, transport=transport)
        self.reader = NotionReader(self.client, self.sync.scope)
        self.sync.reader = self.reader
        self._restore_scope()

    def require(self, owner):
        self.deployment.active()
        if (owner is not self.owner or owner.id != 'founder-test' or owner.role != 'native'
                or not {'native_write', 'project_context_write'} <= set(owner.permissions)
                or owner.db.path != self.folder / 'founder-test.sqlite3'):
            raise PermissionError('Use the selected isolated founder owner and existing permissions.')

    def _restore_scope(self):
        permission = self.cache.read().get('notion_permission')
        if permission:
            value = permission['scope']
            if (value['owner'] != self.owner.id or len(value['pages']) != 3
                    or {page_id(p['id']) for p in value['pages']} != PAGE_IDS
                    or {p['id']: p['kind'] for p in value['pages']} != {page_id(p[0]): p[2] for p in PAGES}
                    or permission['purpose'] != PURPOSE or value['max_age_seconds'] != 300
                    or value['max_page_bytes'] != 524288
                    or instant(value['expires_at']) > instant(self.deployment.value['expires_at'])):
                raise PermissionError('Saved permission exceeds the reviewed exact-page ceiling.')
            self.sync.scope = SyncScope(value, approved_sha256=permission['sha256'], clock=self.clock)
        else:
            self.sync.scope = SyncScope(clock=self.clock)
        self.reader.scope = self.sync.scope
        self.store.binding = digest({'owner': self.owner.id, 'purpose': PURPOSE,
            'deployment': self.deployment.review_sha256, 'permission': permission['sha256'] if permission else None})

    def authorize(self):
        self.require(self.owner)
        self.sync.scope.require(self.owner.id)

    def publish(self, value, expected):
        result = self.cache.publish(value, expected)
        self._restore_scope()
        return result

    def status(self, owner):
        self.require(owner)
        value = self.cache.read()
        permission = value.get('notion_permission')
        try:
            self.authorize()
            permitted = True
        except PermissionError:
            permitted = False
        return {'owner': owner.id, 'cache_revision': value['revision'], 'callback': CALLBACK,
            'purpose': PURPOSE, 'pages': [{'id': p[0], 'title': p[1], 'url': 'https://app.notion.com/p/' + p[0]} for p in PAGES],
            'permission_active': permitted, 'permission_expires_at': permission['scope']['expires_at'] if permission else None,
            'workspace_id': permission['scope']['workspace_id'] if permission else None,
            'connection_state': value.get('notion_connection_state', 'disconnected'), 'sync': self.sync.status(),
            'failure_code': value.get('notion_failure_code'),
            'sources': [{k: v for k, v in source.items() if k != 'records'} for source in value['sources'].values()],
            'new_research_records': sum(len(s.get('records', [])) for s in value['sources'].values()),
            'research_index': [{k: record[k] for k in ('id', 'page_id', 'summary_sha256', 'review_status', 'production_eligible')}
                for source in value['sources'].values() for record in source.get('records', [])],
            'owner_writing_examples_authorized': False, 'edit_history_authorized': False,
            'notice': 'Only these three page bodies may be fetched. No descendants, linked pages, workspace search, attachments, private writing examples or edit history. Page opening/status checks never connect or sync. Provider OAuth may offer broader capabilities; ACC invokes metadata checks and exact-page fetch only. Last sign-in is revalidated on explicit Sync; it is not proof of current access.'}

    def connect(self, owner, data, browser):
        self.require(owner)
        fields = {'workspace_id', 'valid_days', 'confirmed', 'cache_revision', 'request_id', 'purpose'}
        if (set(data) != fields or data['confirmed'] is not True or data['purpose'] != PURPOSE
                or type(data['valid_days']) is not int or not 1 <= data['valid_days'] <= 7
                or not isinstance(data['request_id'], str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,80}', data['request_id'])):
            raise ValueError('Confirm the exact pages, purpose, workspace and bounded permission lifetime.')
        workspace = page_id(data['workspace_id'])
        with self.lock:
            value = self.cache.read()
            if (value.get('notion_permission') or {}).get('request_id') == data['request_id']:
                if self.pending_auth and self.pending_auth['command_sha256'] == digest(data):
                    return dict(self.pending_auth['response'])
                raise BlockingIOError('That authorization was already attempted or interrupted; start a new explicit Connect action.')
            if data['cache_revision'] != value['revision']:
                raise BlockingIOError('Source permission changed; review the current connection scope.')
            expiry = min(self.clock() + timedelta(days=data['valid_days']), instant(self.deployment.value['expires_at']))
            if expiry <= self.clock():
                raise PermissionError('Deployment permission expired; no renewal.')
            old = value.get('notion_permission')
            scope = {'version': 1, 'id': 'founder-notion-exact-pages', 'revision': old['scope']['revision'] + 1 if old else 1,
                'enabled': True, 'owner': owner.id, 'workspace_id': workspace, 'expires_at': expiry.isoformat(),
                'pages': [{'id': page_id(p[0]), 'kind': p[2]} for p in PAGES], 'discover_records': True,
                'max_age_seconds': 300, 'max_page_bytes': 524288}
            value['notion_permission'] = {'scope': scope, 'sha256': digest(scope), 'purpose': PURPOSE,
                'confirmed_at': self.clock().isoformat(), 'request_id': data['request_id'], 'command_sha256': digest(data)}
            value['notion_connection_state'] = 'authorization_pending'
            value.pop('notion_failure_code', None)
            self.publish(value, value['revision'])
            self.client.pending, self.client.session, self.client.tools = None, None, {}
            self.pending_auth, self.pending_browser, self.reviews = None, digest(browser), {}
            try:
                with self.egress.action('connect'):
                    response = self.client.sign_in()
            except (RuntimeError, ValueError, OSError) as error:
                value = self.cache.read(); value['notion_connection_state'] = 'authorization_failed'
                code = error.code if isinstance(error, Unavailable) and error.code in SAFE_FAILURES else 'connection_or_response'
                value['notion_failure_code'] = code
                self.publish(value, value['revision'])
                raise Unavailable(code) from None
            self.pending_auth = {'command_sha256': digest(data), 'response': response}
            return response

    def callback(self, owner, query, browser):
        self.require(owner)
        with self.lock:
            if not self.pending_browser or not secrets.compare_digest(self.pending_browser, digest(browser)):
                raise PermissionError('Use the browser that explicitly started this Notion authorization.')
            self.pending_browser, self.pending_auth = None, None
            try:
                with self.egress.action('callback'):
                    self.client.callback(query)
                    self.client.open()
                    workspace = page_id(self.client.call('get_self', {})['workspace']['id'])
                    if workspace != self.sync.scope.value['workspace_id']:
                        raise Unavailable('wrong_workspace')
                    access = self.client.call('get_tool_access', {}).get('current_tool_access', {})
                    if access.get('fetch', {}).get('status') != 'available':
                        raise Unavailable('required_read_tools_missing')
            except (RuntimeError, ValueError, OSError, KeyError, TypeError) as error:
                value = self.cache.read(); value['notion_connection_state'] = 'authorization_failed'
                code = error.code if isinstance(error, Unavailable) and error.code in SAFE_FAILURES else 'authorization_or_workspace_verification_failed'
                value['notion_failure_code'] = code
                self.publish(value, value['revision'])
                self.client.pending, self.client.session, self.client.tools = None, None, {}
                raise Unavailable(code) from None
            value = self.cache.read(); value['notion_connection_state'] = 'connected'
            value.pop('notion_failure_code', None)
            self.publish(value, value['revision'])
            return self.status(owner)  # No page-body fetch on OAuth completion.

    def refresh(self, owner, data):
        self.require(owner)
        if data != {'confirmed': True}:
            raise ValueError('Explicitly choose Sync these three pages now.')
        with self.lock:
            if self.cache.read().get('notion_connection_state') != 'connected':
                raise PermissionError('Complete the explicit founder sign-in first.')
            with self.egress.action('refresh'):
                self.sync.refresh()
            self.reviews.clear()
            return self.status(owner)

    def disconnect(self, owner, data):
        self.require(owner)
        if data != {'confirmed': True}:
            raise ValueError('Confirm local Notion permission withdrawal.')
        with self.lock:
            value = self.cache.read()
            permission = value.get('notion_permission')
            if permission and permission['scope']['enabled']:
                permission['scope']['enabled'] = False
                permission['scope']['revision'] += 1
                permission['sha256'] = digest(permission['scope'])
                permission['revoked_at'] = self.clock().isoformat()
                value['notion_connection_state'] = 'disconnected'
                self.publish(value, value['revision'])
            self.client.pending, self.client.session, self.client.tools = None, None, {}
            self.pending_browser, self.pending_auth, self.reviews = None, None, {}
            return self.status(owner)

    def review(self, owner):
        """Only rebind the existing approved texts after explicit founder review."""
        from .intelligence import MAPPING, read_catalog, verified
        self.require(owner); self.authorize()
        value = self.cache.read()
        if value.get('notion_connection_state') != 'connected' or self.sync.status()['state'] != 'fresh':
            raise PermissionError('Sync all three complete pages before reviewing a current application binding.')
        release = self.sync.reviewed_release(owner.id)
        mapping = copy.deepcopy(release['mapping'] if release else load_json(MAPPING))
        catalog = copy.deepcopy(release['catalog'] if release else read_catalog())
        verified(mapping, 'mapping_sha256')
        for entry in mapping['decisions'] + mapping['applications']:
            authorities = [entry['authority']] + ([entry['approval_authority']] if entry.get('approval_authority') else [])
            for authority in authorities:
                identity = page_id(authority['url'])
                source = value['sources'].get(identity)
                if identity not in PAGE_IDS or not source or source['status'] != 'fresh':
                    raise PermissionError('Missing complete authorized authority page.')
                authority.update(source_revision=source['source_revision'], source_sha256=source['sha256'],
                    kind='notion_live_exact_page')
            entry['approval_basis'] = 'Founder explicitly reverified this unchanged bounded application against the displayed live source revisions.'
            entry.pop('binding_sha256'); entry['binding_sha256'] = digest(entry)
        if mapping.get('calendar'):
            calendar = mapping['calendar']
            calendar['decision_binding_sha256'] = next(e['binding_sha256'] for e in mapping['decisions'] if e['id'] == 'fixed-framework-rotation')
            calendar.pop('calendar_sha256'); calendar['calendar_sha256'] = digest(calendar)
        mapping['version'] = 'notion-reviewed-r' + str(value['revision'])
        mapping['live_sync_enabled'] = True
        mapping.pop('mapping_sha256'); mapping['mapping_sha256'] = digest(mapping)
        approved_sha = digest({'mapping': mapping, 'catalog': catalog})
        self.reviews = {approved_sha: {'mapping': mapping, 'catalog': catalog, 'cache_revision': value['revision']}}
        return {'review_sha256': approved_sha, 'cache_revision': value['revision'],
            'entries': [{'id': e['id'], 'text': e['text'], 'kind': e['kind'], 'authorities':
                [e['authority']] + ([e['approval_authority']] if e.get('approval_authority') else [])}
                for e in mapping['decisions'] + mapping['applications']],
            'notice': 'These are EXISTING bounded approved texts, not automatically revised Notion teachings. Compare them against the linked current pages. If any text is obsolete or inaccurate, do not confirm; it remains withheld. This does not approve new research cards or renew a manual excerpt permission.'}

    def approve(self, owner, data):
        self.require(owner)
        if set(data) != {'review_sha256', 'cache_revision', 'confirmed'} or data['confirmed'] is not True:
            raise ValueError('Review and explicitly confirm the exact bounded application release.')
        with self.lock:
            candidate = self.reviews.get(data['review_sha256'])
            if not candidate or candidate['cache_revision'] != data['cache_revision']:
                raise BlockingIOError('The source/application review is unavailable or changed.')
            self.sync.publish_reviewed_release(candidate['mapping'], candidate['catalog'],
                approved_sha256=data['review_sha256'], expected_revision=data['cache_revision'])
            self.reviews.clear()
            return self.status(owner)


def load_deployment(folder, path, approval_sha256):
    path = Path(path)
    if (path.parent != folder or not re.fullmatch(r'notion-intelligence-[A-Za-z0-9_-]+\.review\.json', path.name)
            or path.is_symlink() or path.is_junction() or path.resolve() != path.absolute()):
        raise PermissionError('Use a new, separately reviewed Notion deployment ceiling.')
    deployment = NotionDeployment(load_json(path), folder, approved_sha256=approval_sha256)
    deployment.active()
    return deployment
