"""Explicit, revisioned Notion pull foundation. No connection, timers or startup I/O.

This module never creates a grant, reads a credential or approves a method. The
caller must supply an independently reviewed scope and the existing NotionMCP
client. Local 8023 deliberately supplies neither. Page bodies are hashed in
memory; only bounded research-card metadata is retained, never transcripts.
"""
import copy
import hashlib
import json
import os
import re
import threading
import uuid
from contextlib import contextmanager, nullcontext
from datetime import datetime, timezone
from pathlib import Path

from src.notion_context import Unavailable, page_id
from src.owner_config import digest


def now():
    return datetime.now(timezone.utc)


def checksum(text):
    return hashlib.sha256(text.encode('utf8')).hexdigest()


def instant(text):
    if not isinstance(text, str):
        raise ValueError('An explicit source/permission timestamp is required.')
    value = datetime.fromisoformat(text.replace('Z', '+00:00'))
    if value.tzinfo is None:
        raise ValueError('An explicit source/permission timezone is required.')
    return value


class SyncScope:
    """A future separately approved read scope, not a provider authorization."""
    def __init__(self, value=None, *, approved_sha256=None, clock=now):
        self.value = copy.deepcopy(value)
        self.approved_sha256, self.clock = approved_sha256, clock
        if value is None:
            return
        fields = {'version', 'id', 'revision', 'enabled', 'owner', 'workspace_id',
            'expires_at', 'pages', 'discover_records', 'max_age_seconds', 'max_page_bytes'}
        if (set(value) != fields or value['version'] != 1 or type(value['revision']) is not int
                or value['revision'] < 1 or type(value['enabled']) is not bool
                or type(value['discover_records']) is not bool or not value['owner']
                or not 60 <= value['max_age_seconds'] <= 86400
                or not 1024 <= value['max_page_bytes'] <= 524288):
            raise ValueError('Use the bounded, versioned Notion synchronization scope.')
        instant(value['expires_at'])
        page_id(value['workspace_id'])
        if not isinstance(value['pages'], list) or not 1 <= len(value['pages']) <= 128:
            raise ValueError('Explicitly authorize 1–128 page identities.')
        identities = []
        for page in value['pages']:
            if (set(page) != {'id', 'kind'} or page['kind'] not in
                    {'research_registry', 'method_cards', 'source_metadata', 'product_decision'}):
                raise ValueError('Transcripts, attachments and unrestricted subtree reads are excluded.')
            identities.append(page_id(page['id']))
        if len(set(identities)) != len(identities):
            raise ValueError('Duplicate authorized page identity.')

    def require(self, owner):
        v = self.value
        if (v is None or not v['enabled'] or self.approved_sha256 != digest(v)
                or owner != v['owner'] or self.clock() >= instant(v['expires_at'])):
            raise PermissionError('Notion sync is disconnected, unapproved, revoked, expired or belongs to another owner.')
        return v


class RevisionCache:
    """Immutable snapshots plus atomic head. No database or automatic directory creation.

An optional persistent directory must already pass a caller-supplied privacy
guard. Future activation must bind its head/owner/scope; it is not a backup of
permissions and must never be restored over newer authorization state.
"""
    def __init__(self, owner, directory=None, *, privacy_check=None):
        self.owner, self.lock = owner, threading.RLock()
        self.directory = Path(directory) if directory is not None else None
        self._value = {'version': 1, 'owner': owner, 'revision': 0, 'sources': {},
            'scope_sha256': None, 'state': 'disconnected', 'last_success_at': None}
        if self.directory is not None:
            if (not self.directory.is_absolute() or self.directory.is_symlink()
                    or not self.directory.is_dir() or privacy_check is None):
                raise PermissionError('An existing protected cache directory and privacy guard are required.')
            privacy_check(self.directory)
            self.privacy_check = privacy_check
            self.read()

    def read(self):
        with self.lock:
            if self.directory is not None:
                self.privacy_check(self.directory)
                head = self.directory / 'head.json'
                if head.is_symlink():
                    raise PermissionError('Cache links are not allowed.')
                if head.exists():
                    pointer = json.loads(head.read_text(encoding='utf8'))
                    name = pointer['snapshot']
                    if not re.fullmatch(r'r[1-9][0-9]*-[0-9a-f]{32}\.json', name):
                        raise PermissionError('Invalid snapshot identity.')
                    path = self.directory / name
                    if path.is_symlink():
                        raise PermissionError('Cache links are not allowed.')
                    value = json.loads(path.read_text(encoding='utf8'))
                    if digest(value) != pointer['sha256'] or value['owner'] != self.owner:
                        raise PermissionError('Snapshot integrity or owner mismatch.')
                    if value['revision'] < self._value['revision']:
                        raise PermissionError('A stale cache head cannot replay authorization state.')
                    self._value = value
                elif self._value['revision']:
                    raise PermissionError('Previously recorded cache head disappeared.')
            return copy.deepcopy(self._value)

    @contextmanager
    def writer(self):
        if self.directory is None:
            yield
            return
        # Cross-process publication exclusion, not an application request drain.
        # A crash can leave this marker. Never break it or infer a safe writer
        # from elapsed time; recovery needs an explicit supervised decision.
        self.privacy_check(self.directory)
        marker = self.directory / 'publish.lock'
        try:
            stream = marker.open('x', encoding='utf8')
        except FileExistsError:
            raise BlockingIOError('Cache publication is active or interrupted; no automatic lock repair.') from None
        try:
            with stream:
                stream.write('exclusive snapshot publication\n')
                stream.flush()
                os.fsync(stream.fileno())
            yield
        finally:
            marker.unlink()

    def publish(self, value, expected_revision):
        with self.lock, self.writer():
            old = self.read()
            if old['revision'] != expected_revision or value['owner'] != self.owner:
                raise BlockingIOError('Concurrent snapshot or owner changed; nothing published.')
            result = copy.deepcopy(value)
            result['revision'] = expected_revision + 1
            if self.directory is not None:
                name = 'r' + str(result['revision']) + '-' + uuid.uuid4().hex + '.json'
                def write(path, body):
                    with path.open('x', encoding='utf8', newline='\n') as stream:
                        json.dump(body, stream, ensure_ascii=False, sort_keys=True)
                        stream.flush()
                        os.fsync(stream.fileno())
                write(self.directory / name, result)
                temporary = self.directory / ('head-' + uuid.uuid4().hex + '.tmp')
                write(temporary, {'snapshot': name, 'sha256': digest(result)})
                # Interruption before replacement leaves the previous complete head.
                os.replace(temporary, self.directory / 'head.json')
            self._value = result
            return copy.deepcopy(result)


class NotionReader:
    """Reuse NotionMCP's fixed endpoint/read-tool enforcement, without a new transport.

    Never search an entire workspace or follow links to unapproved pages. The
    same explicit allowlist is checked before every fetch, including refreshes.
    """
    def __init__(self, client, scope, *, network_scope=nullcontext):
        self.client, self.scope, self.network_scope = client, scope, network_scope

    def fetch(self, owner, identity):
        v = self.scope.require(owner)
        identity = page_id(identity)
        if identity not in {page_id(p['id']) for p in v['pages']}:
            raise PermissionError('Page is outside the independently approved allowlist.')
        with self.client.lock, self.network_scope():
            self.scope.require(owner)
            self.client.open()
            if page_id(self.client.call('get_self', {})['workspace']['id']) != page_id(v['workspace_id']):
                raise Unavailable('wrong_workspace')
            access = self.client.call('get_tool_access', {}).get('current_tool_access', {})
            if access.get('fetch', {}).get('status') != 'available':
                raise Unavailable('fetch_unavailable')
            self.scope.require(owner)
            result = self.client.call('fetch', {'id': identity})
            self.scope.require(owner)
        if page_id(result.get('id') or result.get('url')) != identity:
            raise Unavailable('wrong_page_identity')
        return result


def discover(text, identity):
    """Discover named cards/records inside permitted pages; references confer no approval."""
    result = {}
    pattern = r'(?m)^(?:#{1,6}\s*|<b>)(?:New proposed method\s+)?(DK-\d{3,}|M\d{2,})\b([^\n]{0,600})'
    for match in re.finditer(pattern, text):
        if len(result) >= 1000 and match[1] not in result:
            raise Unavailable('research_record_bound')
        summary = re.sub(r'<[^>]+>', '', match[0]).strip('# ')[:600]
        result[match[1]] = {'id': match[1], 'page_id': identity, 'summary': summary,
            'summary_sha256': checksum(summary), 'review_status': 'research_pending',
            'production_eligible': False, 'evidence': 'unverified_new_record_metadata',
            'rights': 'Bounded research metadata only; no transcript/redistribution approval.'}
    return list(result.values())


class NotionSync:
    def __init__(self, owner, *, scope=None, cache=None, reader=None, clock=now):
        self.owner, self.clock = owner, clock
        self.scope = scope or SyncScope(clock=clock)
        self.cache = cache or RevisionCache(owner)
        if self.cache.owner != owner:
            raise PermissionError('Cache belongs to another owner.')
        self.reader, self.lock = reader, threading.RLock()

    def reviewed_release(self, owner):
        if owner != self.owner:
            raise PermissionError('Knowledge release belongs to another owner.')
        value = self.cache.read()
        release = value.get('reviewed_release')
        if release is None:
            return None
        # Do not fall back to the older seed after a live release is revoked.
        self.scope.require(owner)
        if value['scope_sha256'] != digest(self.scope.value) or digest(release['data']) != release['review_sha256']:
            raise PermissionError('Knowledge release permission/integrity changed; no stale release replay.')
        return copy.deepcopy(release['data'])

    def publish_reviewed_release(self, mapping, catalog, *, approved_sha256, expected_revision):
        """Future operator-only exact-digest review boundary, not an HTTP endpoint.

        Refresh never calls this. Page text saying 'approved' never calls this.
        Explicit review of this release may approve narrow application text; it
        must not promote the underlying research cards. No permission is issued.
        This lets authorized knowledge grow as data without rewriting Python or
        regenerating a browser bundle. The present preview has no live scope.
        """
        from .intelligence import verified, validate_catalog
        with self.lock:
            scope = self.scope.require(self.owner)
            data = {'mapping': copy.deepcopy(mapping), 'catalog': copy.deepcopy(catalog)}
            if approved_sha256 != digest(data):
                raise PermissionError('Explicit approval of the exact release digest is required.')
            verified(data['mapping'], 'mapping_sha256')
            validate_catalog(data['catalog'])
            if (mapping['owner_scope'] != [self.owner]
                    or mapping['research_catalog_sha256'] != catalog['catalog_sha256']):
                raise PermissionError('Release catalog or selected owner mismatch.')
            before = self.cache.read()
            if before['scope_sha256'] != digest(scope):
                raise PermissionError('Refresh the exact reviewed source scope first.')
            for entry in mapping['decisions'] + mapping['applications']:
                verified(entry, 'binding_sha256')
                if (entry['owners'] != [self.owner] or entry['scope'] != 'founder_personal_writing_workflow_only'
                        or entry['kind'] not in {'product_decision', 'method_application'}):
                    raise PermissionError('Release cannot broaden approval type or owner scope.')
                authorities = [entry['authority']] + ([entry['approval_authority']] if entry.get('approval_authority') else [])
                for authority in authorities:
                    if not authority.get('source_sha256') or not self.permits(self.owner, authority):
                        raise PermissionError('Every approval must bind exact fresh authorized Notion content and revision.')
            # A sync release never flips pending cards into production policy.
            if any(m.get('production_eligible') for m in catalog['methods']):
                raise PermissionError('Whole research-card production approval is outside this release contract.')
            result = copy.deepcopy(before)
            result['reviewed_release'] = {'data': data, 'review_sha256': approved_sha256}
            self.scope.require(self.owner)
            return self.cache.publish(result, expected_revision)

    def status(self):
        value = self.cache.read()
        try:
            scope = self.scope.require(self.owner)
        except PermissionError:
            return {'state': 'disconnected', 'cache_revision': value['revision'],
                'last_success_at': value['last_success_at'],
                'notice': 'Live Notion synchronization is disabled/unavailable. Reviewed local snapshots are not live Notion access.'}
        state = value['state']
        checked = value.get('last_attempt_at') or value['last_success_at']
        if (value['scope_sha256'] != digest(scope) or not checked
                or (self.clock() - instant(checked)).total_seconds() > scope['max_age_seconds']):
            state = 'stale'
        return {'state': state, 'cache_revision': value['revision'], 'last_success_at': value['last_success_at'],
            'discovered_research_records': sum(len(s.get('records', [])) for s in value['sources'].values()),
            'notice': 'Notion synchronization is ' + state + '; only fresh, permitted, separately approved applications may be used.'}

    def refresh(self):
        """Explicit pull only. No implicit sign-in, retry, startup fetch or timer."""
        with self.lock:
            scope = self.scope.require(self.owner)
            if self.reader is None:
                raise PermissionError('No separately authorized Notion adapter is connected.')
            before = self.cache.read()
            result = copy.deepcopy(before)
            result.update(scope_sha256=digest(scope), sources={}, state='fresh')
            captured = self.clock().isoformat()
            for permitted in scope['pages']:
                identity = page_id(permitted['id'])
                previous = before['sources'].get(identity, {})
                observed = previous.get('last_observed', previous)
                try:
                    self.scope.require(self.owner)
                    page = self.reader.fetch(self.owner, identity)
                    text = page.get('text')
                    if (page_id(page.get('id') or page.get('url')) != identity
                            or not isinstance(text, str) or not text.strip()
                            or len(text.encode()) > scope['max_page_bytes']):
                        raise Unavailable('invalid_or_oversized_page')
                    edited = page.get('page_last_edited_at')
                    instant(edited)
                    if observed.get('source_revision') and instant(edited) < instant(observed['source_revision']):
                        raise Unavailable('source_revision_regression')
                    partial = bool(page.get('truncated') or page.get('unknown_block_count'))
                    content_hash = checksum(text)
                    if previous.get('status') == 'fresh' and previous.get('sha256') == content_hash and previous.get('source_revision') == edited:
                        records = previous.get('records', [])
                    else:
                        records = discover(text, identity) if scope['discover_records'] and permitted['kind'] != 'product_decision' else []
                    result['sources'][identity] = {'page_id': identity,
                        'url': 'https://app.notion.com/p/' + identity.replace('-', ''),
                        'source_revision': edited, 'sha256': content_hash, 'checked_at': captured,
                        'status': 'partial' if partial else 'fresh', 'records': records,
                        'changed_since_previous': bool(observed.get('changed_since_previous')
                            or (observed.get('sha256') and observed['sha256'] != content_hash))}
                    if partial:
                        result['state'] = 'partial'
                except (Unavailable, OSError, ValueError, TypeError, KeyError) as error:
                    # Do not retain raw provider errors or silently serve old content.
                    code = error.code if isinstance(error, Unavailable) else 'refresh_failed'
                    result['sources'][identity] = {'page_id': identity, 'status': 'unavailable',
                        'failure_code': code, 'checked_at': captured, 'records': [],
                        'last_observed': {k: observed[k] for k in ('source_revision', 'sha256', 'changed_since_previous') if k in observed}}
                    result['state'] = 'partial'
            self.scope.require(self.owner)
            result['last_attempt_at'] = captured
            if result['state'] == 'fresh':
                result['last_success_at'] = captured
            return self.cache.publish(result, before['revision'])

    def permits(self, owner, binding):
        if owner != self.owner:
            return False
        value = self.cache.read()
        # Explicit code-reviewed local snapshot is allowed while no live scope
        # has ever been configured. It is always labelled as a dated snapshot.
        if self.scope.value is None and not value['revision']:
            return True
        try:
            scope = self.scope.require(owner)
        except PermissionError:
            return False
        source = value['sources'].get(page_id(binding['url']))
        if (not source or source['status'] != 'fresh' or value['scope_sha256'] != digest(scope)
                or (self.clock() - instant(source['checked_at'])).total_seconds() > scope['max_age_seconds']):
            return False
        # Existing approvals are bound to the reviewed authority revision. A
        # changed page is withheld until a separately reviewed binding matches.
        return (instant(source['source_revision']) == instant(binding['source_revision'])
            and (not binding.get('source_sha256') or binding['source_sha256'] == source['sha256'])
            and (binding.get('source_sha256') == source['sha256'] or not source.get('changed_since_previous')))
