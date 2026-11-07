"""Local founder preview on 8023. New protected stores only; no live configuration."""
import argparse
import contextvars
import ctypes
import hashlib
import html
import json
import os
import re
import secrets
import socket
import sqlite3
import sys
import threading
import uuid
from contextlib import ExitStack, closing
from datetime import date
from http.cookies import SimpleCookie
from pathlib import Path
from socketserver import TCPServer
from urllib.error import HTTPError
from urllib.parse import unquote, urlsplit, parse_qs
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener

from tools.hosted_runtime import BoundedServer

ROOT = Path(__file__).resolve().parents[2]
STATIC = Path(__file__).resolve().parent / 'static'
X_NETWORK = contextvars.ContextVar('founder_x_network', default=None)


class FounderPreviewServer(BoundedServer):
    """Literal loopback HTTP metadata; never resolve a name while binding."""
    def server_bind(self):
        if (self.address_family != socket.AF_INET or not isinstance(self.server_address, tuple)
                or len(self.server_address) != 2 or self.server_address[0] != '127.0.0.1'):
            raise ValueError('Founder preview must bind to literal IPv4 loopback.')
        TCPServer.server_bind(self)
        self.server_name = '127.0.0.1'
        self.server_port = self.server_address[1]


def private_directory(parent, *, resume=None):
    """Create a NEW protected Windows directory; never change an existing ACL."""
    from tools.founder_onboarding.oauth import require
    require(os.name == 'nt', 'This preview requires the existing Windows privacy/DPAPI implementation.')
    parent = Path(parent).absolute()
    require(all(not p.is_symlink() and not p.is_junction() and p.resolve() == p.absolute() for p in (parent, *parent.parents)), 'Redirected preview path refused.')
    adv, kernel = ctypes.WinDLL('advapi32', use_last_error=True), ctypes.WinDLL('kernel32', use_last_error=True)
    kernel.GetCurrentProcess.restype = ctypes.c_void_p
    kernel.CloseHandle.argtypes = [ctypes.c_void_p]
    kernel.LocalFree.argtypes = [ctypes.c_void_p]
    handle = ctypes.c_void_p()
    adv.OpenProcessToken.argtypes = [ctypes.c_void_p, ctypes.c_uint32, ctypes.POINTER(ctypes.c_void_p)]
    require(adv.OpenProcessToken(kernel.GetCurrentProcess(), 8, ctypes.byref(handle)), 'Cannot verify current Windows owner.')
    try:
        size = ctypes.c_uint32()
        adv.GetTokenInformation.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_void_p, ctypes.c_uint32, ctypes.POINTER(ctypes.c_uint32)]
        adv.GetTokenInformation(handle, 1, None, 0, ctypes.byref(size))
        buffer = ctypes.create_string_buffer(size.value)
        require(adv.GetTokenInformation(handle, 1, buffer, size.value, ctypes.byref(size)), 'Cannot verify owner SID.')
        sid = ctypes.c_void_p.from_buffer(buffer).value
        text = ctypes.c_void_p()
        adv.ConvertSidToStringSidW.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p)]
        require(adv.ConvertSidToStringSidW(sid, ctypes.byref(text)), 'Cannot encode owner SID.')
        try:
            owner = ctypes.wstring_at(text)
        finally:
            kernel.LocalFree(text)
    finally:
        kernel.CloseHandle(handle)
    def descriptor_text(path):
        size = ctypes.c_uint32()
        adv.GetFileSecurityW.argtypes = [ctypes.c_wchar_p, ctypes.c_uint32, ctypes.c_void_p, ctypes.c_uint32, ctypes.POINTER(ctypes.c_uint32)]
        adv.GetFileSecurityW(str(path), 4, None, 0, ctypes.byref(size))
        require(0 < size.value <= 65536, 'Cannot inspect preview privacy metadata.')
        buffer = ctypes.create_string_buffer(size.value)
        require(adv.GetFileSecurityW(str(path), 4, buffer, size.value, ctypes.byref(size)), 'Cannot read preview privacy metadata.')
        output = ctypes.c_void_p()
        adv.ConvertSecurityDescriptorToStringSecurityDescriptorW.argtypes = [ctypes.c_void_p, ctypes.c_uint32, ctypes.c_uint32, ctypes.POINTER(ctypes.c_void_p), ctypes.c_void_p]
        require(adv.ConvertSecurityDescriptorToStringSecurityDescriptorW(buffer, 1, 4, ctypes.byref(output), None), 'Cannot decode preview privacy metadata.')
        try:
            return ctypes.wstring_at(output)
        finally:
            kernel.LocalFree(output)
    parent_security = descriptor_text(parent)
    require(not re.search(r'\((?:OA|XA|ZA);', parent_security), 'Unsupported parent ACL; no private directory created.')
    for rights, principal in re.findall(r'\(A;[^;]*;([^;]*);[^;]*;[^;]*;([^;)]+)\)', parent_security):
        if principal in {owner, 'SY', 'BA'}:
            continue
        mask = int(rights, 16) if rights.startswith('0x') else 0 if rights in {'FR', 'FX', 'FRFX'} else 0xffffffff
        require(not mask & 0xd0046, 'An untrusted principal can replace private storage through its parent; no directory created.')
    if resume is not None:
        path = Path(resume).absolute()
        require(path.parent == parent and re.fullmatch(r'founder-onboarding-[0-9a-f]{32}', path.name)
            and path.is_dir() and not path.is_symlink() and not path.is_junction() and path.resolve() == path,
            'Resume only the exact existing isolated founder directory.')
        actual = descriptor_text(path)
        require(actual.startswith('D:P') and set(re.findall(r'\(A;[^)]*;;;([^;)]+)\)', actual)) == {owner, 'SY'}, 'Existing preview privacy changed; resume refused.')
        return path
    descriptor = ctypes.c_void_p()
    adv.ConvertStringSecurityDescriptorToSecurityDescriptorW.argtypes = [ctypes.c_wchar_p, ctypes.c_uint32, ctypes.POINTER(ctypes.c_void_p), ctypes.c_void_p]
    require(adv.ConvertStringSecurityDescriptorToSecurityDescriptorW('D:P(A;OICI;FA;;;SY)(A;OICI;FA;;;' + owner + ')', 1, ctypes.byref(descriptor), None), 'Cannot prepare private directory protection.')
    class Attributes(ctypes.Structure):
        _fields_ = [('size', ctypes.c_uint32), ('descriptor', ctypes.c_void_p), ('inherit', ctypes.c_int)]
    attributes = Attributes(ctypes.sizeof(Attributes), descriptor, 0)
    kernel.CreateDirectoryW.argtypes = [ctypes.c_wchar_p, ctypes.POINTER(Attributes)]
    path = parent / ('founder-onboarding-' + uuid.uuid4().hex)
    try:
        require(kernel.CreateDirectoryW(str(path), ctypes.byref(attributes)), 'Could not create a new protected isolated directory.')
    finally:
        kernel.LocalFree(descriptor)
    actual = descriptor_text(path)
    require(actual.startswith('D:P') and set(re.findall(r'\(A;[^)]*;;;([^;)]+)\)', actual)) == {owner, 'SY'}, 'New directory privacy did not match; preview stopped.')
    return path


class ProtectedStore:
    def __init__(self, path, protect):
        self.path, self.protect = Path(path), protect

    def save(self, value):
        protected = self.protect(json.dumps(value).encode())
        temporary = self.path.with_name(self.path.name + '.' + secrets.token_hex(8) + '.tmp')
        with temporary.open('xb') as stream:
            stream.write(protected)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, self.path)


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        from tools.founder_onboarding.oauth import Refused
        raise Refused('X redirected a token/API request; the request was refused.')


def x_request(url, body=None, headers=None):
    from tools.founder_onboarding.oauth import TOKEN_URL, PROFILE_URL, Refused, require
    require((url == TOKEN_URL and body is not None) or (url == PROFILE_URL and body is None), 'Unapproved X endpoint.')
    scope = X_NETWORK.set(set())
    try:
        request = Request(url, data=body, headers=headers or {}, method='POST' if body is not None else 'GET')
        with build_opener(ProxyHandler({}), NoRedirect()).open(request, timeout=12) as response:
            raw = response.read(65537)
            require(len(raw) <= 65536, 'X response exceeded its bound.')
            return json.loads(raw)
    except Refused:
        raise
    except HTTPError as error:
        raise Refused({401: 'X authorization is missing or expired.', 402: 'X requires API credit/access. No retry was made.',
            403: 'X refused this app or scope. Check its Developer Console settings.', 429: 'X rate-limited this request. No retry was made.'}.get(error.code,
                'X could not complete the request. No retry was made.')) from None
    except Exception:
        raise Refused('X connection or response failed. No retry was made; no remote details were logged.') from None
    finally:
        X_NETWORK.reset(scope)


def install_isolation(folder, databases, *, port=8023, allow_x=False, research_egress=None, notion_egress=None):
    """Process-local audit boundary. Only new preview DBs and the two X URLs."""
    from tools.founder_onboarding.oauth import require
    allowed = {p.resolve() for p in databases}
    def audit(event, args):
        if event == 'sqlite3.connect':
            value = os.fsdecode(args[0])
            if value.startswith('file:'):
                value = unquote(urlsplit(value).path).lstrip('/')
            require(Path(value).resolve() in allowed, 'A database outside the isolated preview was refused.')
        if event == 'open' and isinstance(args[0], (str, bytes, os.PathLike)):
            path = Path(os.fsdecode(args[0])).absolute()
            if path.suffix.lower() == '.key':
                require(research_egress is not None and research_egress.permits_key_open(path), 'Credential reads require the dedicated consented evaluation fence.')
            if path.suffix.lower() == '.dpapi' and not allow_x:
                require(notion_egress is not None and notion_egress.permits_vault(path),
                    'Only the dedicated foreground Notion vault may be accessed after explicit authorization.')
            if path.suffix.lower() in {'.db', '.sqlite', '.sqlite3', '.dpapi', '.jsonl'} or path.name in {'.env', 'auth.json'} or path.name.startswith('.env.'):
                require(path.is_relative_to(folder), 'Existing databases, credentials and transcripts are unavailable to this preview.')
        if event == 'subprocess.Popen':
            require(False, 'Subprocesses and model runtimes are disabled in this preview.')
        if event in {'socket.gethostbyname', 'socket.gethostbyaddr', 'socket.getnameinfo'}:
            require(False, 'Only the explicitly scoped fixed-host resolver is available.')
        if event == 'socket.getaddrinfo':
            if research_egress is not None and research_egress.permits_dns(args[0], args[1]):
                return
            if notion_egress is not None and notion_egress.permits_dns(args[0], args[1]):
                return
            require(allow_x and X_NETWORK.get() is not None and args[0] == 'api.x.com' and args[1] == 443,
                'DNS is unavailable outside the exact approved transport scope.')
        if event == 'socket.bind':
            require(args[1] == ('127.0.0.1', port), 'Preview may bind only its fixed loopback port.')
        if event == 'socket.connect':
            if research_egress is not None and research_egress.permits_connect(args[1]):
                return
            if notion_egress is not None and notion_egress.permits_connect(args[1]):
                return
            scope = X_NETWORK.get()
            require(allow_x and scope is not None and args[1][0] in scope and args[1][1] == 443, 'External traffic is disabled outside the explicitly enabled X OAuth/profile transport.')
    sys.addaudithook(audit)
    original = socket.getaddrinfo
    def resolve(host, port, *args, **kwargs):
        if research_egress is not None and research_egress.permits_dns(host, port):
            result = original(host, port, *args, **kwargs)
            research_egress.resolved(result)
            return result
        if notion_egress is not None and notion_egress.permits_dns(host, port):
            result = original(host, port, *args, **kwargs)
            notion_egress.resolved(result)
            return result
        scope = X_NETWORK.get()
        require(allow_x and scope is not None and host == 'api.x.com' and port == 443, 'External DNS is deferred in the manual journey.')
        result = original(host, port, *args, **kwargs)
        scope.update(value[4][0] for value in result)
        return result
    socket.getaddrinfo = resolve


def create_owners(folder):
    """Four empty dev stores. No fictional user/history/business records seeded."""
    from src.db import Database
    from src.native_brain_dump import install_native_schema
    from src.project_contributions import install_schema
    from src.owner_config import digest
    from src.owner_database import identity, schema_digest
    from src.private_storage import code_hashes
    from src.storage_owners import OwnerRegistry
    manifest = {'version': 1, 'primary_owner': 'preview-history', 'owners': []}
    for name, role in (('preview-history', 'history'), ('founder-test', 'native'), ('preview-native-two', 'native'), ('preview-writing', 'writing')):
        db = Database(folder / (name + '.sqlite3'))
        permissions = []
        if role == 'native':
            with db.connect() as con:
                install_native_schema(con)
                install_schema(con)
            permissions = ['native_write', 'writing_write', 'reading_write', 'project_context_write']
        elif role == 'writing':
            permissions = ['writing_write']
        backup = folder / (name + '-backup.sqlite3')
        with closing(sqlite3.connect(db.path)) as source, closing(sqlite3.connect(backup)) as target:
            source.backup(target)
        with db.connect() as con:
            schema = schema_digest(con)
        receipt = {'version': 1, 'state': 'approved-owner-access', 'owner': name, 'role': role, 'source': str(db.path),
            'source_identity': identity(db.path), 'backup': str(backup), 'backup_sha256': hashlib.sha256(backup.read_bytes()).hexdigest(),
            'schema_sha256': schema, 'code_hashes': code_hashes(), 'permissions': permissions}
        receipt['receipt_sha256'] = digest(receipt)
        path = folder / (name + '-access.json')
        path.write_text(json.dumps(receipt), encoding='utf8')
        manifest['owners'].append({'id': name, 'label': 'Founder test' if name == 'founder-test' else 'Empty isolated ' + role,
            'role': role, 'source': str(db.path), 'receipt': str(path), 'receipt_sha256': receipt['receipt_sha256']})
    return OwnerRegistry.open_approved(manifest)


def resume_owners(folder):
    """Load only new-preview receipts; never read OAuth credential files."""
    from src.owner_config import load_json
    from src.storage_owners import OwnerRegistry
    from .oauth import require
    manifest = {'version': 1, 'primary_owner': 'preview-history', 'owners': []}
    for name, role in (('preview-history', 'history'), ('founder-test', 'native'), ('preview-native-two', 'native'), ('preview-writing', 'writing')):
        path = folder / (name + '-access.json')
        receipt = load_json(path)
        require(receipt['owner'] == name and receipt['role'] == role and receipt['source'] == str(folder / (name + '.sqlite3'))
            and receipt['backup'] == str(folder / (name + '-backup.sqlite3')), 'An isolated receipt points outside its exact owner storage.')
        manifest['owners'].append({'id': name, 'label': 'Founder test' if name == 'founder-test' else 'Empty isolated ' + role,
            'role': role, 'source': receipt['source'], 'receipt': str(path), 'receipt_sha256': receipt['receipt_sha256']})
    return OwnerRegistry.open_approved(manifest)


def handoff(owner, answers):
    """Commit one confirmed user statement into the existing native conversation."""
    from tools.founder_onboarding.oauth import require
    # One transaction through the existing schema, original text retained. Fixed
    # local IDs and explicit native APIs prevent duplicate review submissions.
    cid = 'founder-onboarding-confirmation'
    text = 'I confirmed these onboarding answers myself. Call me ' + answers['name'] + '.\n'
    text += 'What brings me to ACC: ' + answers['purpose'] + '. ' + answers['purpose_detail']
    text += '\nMy chosen interests: ' + ', '.join(answers['interests'])
    text += '\nCreators I name as inspirations (not a following claim): ' + ', '.join('@' + name for name in answers['inspirations'])
    text += '\nResources I supplied (not read by ACC): ' + ', '.join(answers['resources'])
    view = owner.native.create_brain_dump_thread({'id': cid, 'date': date.today().isoformat(), 'title': 'My confirmed onboarding context'})
    acknowledgement = 'Your confirmed context is saved in this isolated founder test. Let’s find a useful next step together.'
    if not view['turns']:
        view = owner.native.start_conversation_turn(cid, text, 'text')
    else:
        require(view['turns'][0]['speaker'] == 'user' and view['turns'][0]['text'] == text, 'The saved confirmation differs. Nothing was overwritten.')
    if view['status'] == 'thinking' and len(view['turns']) == 1:
        owner.native.save_conversation_assistant_turn(cid, acknowledgement,
            model='offline', response_diagnostic={'kind': 'offline_onboarding_acknowledgement', 'not_x_derived': True})
    else:
        require(len(view['turns']) == 2 and view['status'] == 'active' and view['turns'][1]['text'] == acknowledgement,
            'The onboarding conversation has changed. No duplicate confirmation was inserted.')
    return cid


def make_handler(registry, flow, *, journey=None, port=8023, conversation_ai=None, source_context=None, marketing_posts=None, notion_connection=None):
    from src.owner_routes import make_owner_handler
    from tools.founder_onboarding.oauth import ORIGIN, Refused, require
    base = make_owner_handler(registry, today_marketing=True, native_ai=conversation_ai)
    browser = secrets.token_urlsafe(32)
    csrf = secrets.token_urlsafe(32)
    claimed = [False]
    lock = threading.RLock()
    class Handler(base):
        def log_message(self, *args):
            pass  # Callback codes, state, cookies and tokens never enter logs.

        def end_headers(self):
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Referrer-Policy', 'no-referrer')
            self.send_header('X-Content-Type-Options', 'nosniff')
            self.send_header('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
            super().end_headers()

        def session(self):
            try:
                cookie = SimpleCookie(self.headers.get('Cookie', ''))
                return secrets.compare_digest(cookie.get('acc_founder').value if cookie.get('acc_founder') else '', browser)
            except Exception:
                return False

        def local(self):
            return self.headers.get('Host') == '127.0.0.1:' + str(port) and self.headers.get('Origin') in (None, 'http://127.0.0.1:' + str(port))

        def redirect(self, target):
            self.send_response(303)
            self.send_header('Location', target)
            self.send_header('Content-Length', '0')
            self.end_headers()

        def do_GET(self):
            path = urlsplit(self.path).path
            if not self.local():
                return self.respond(403, {'error': 'Use the exact loopback preview address.'})
            if path == '/health':
                return self.respond(200, {'preview': 'founder-onboarding', 'manual_journey': journey is not None,
                    'oauth_configured': flow.public()['configured'], 'live_databases_used': False,
                    'conversation_fixture': bool(conversation_ai and conversation_ai.fixture),
                    'real_model_enabled': bool(conversation_ai and not conversation_ai.fixture and conversation_ai.real_armed)})
            if path in {'/', '/onboarding'}:
                with lock:
                    if claimed[0] and not self.session():
                        return self.respond(403, {'error': 'Use the browser that opened this private founder preview.'})
                    claimed[0] = True
                self._set_cookie = True
                page=(STATIC / 'index.html').read_text(encoding='utf8')
                if source_context:
                    page=page.replace('<script defer src="/onboarding.js">','<script defer src="/founder-sources.js"></script><script defer src="/onboarding.js">')
                return self.respond(200, page.encode(), 'text/html; charset=utf-8')
            if not self.session():
                return self.respond(403, {'error': 'Open onboarding in its original browser.'})
            if notion_connection:
                from .notion_transport import CALLBACK_PATH
                if path == CALLBACK_PATH:
                    if not flow.data['confirmed']:
                        return self.respond(403, {'error': 'Confirm the founder profile first.'})
                    try:
                        notion_connection.callback(notion_connection.owner, urlsplit(self.path).query, browser)
                    except (RuntimeError, ValueError, OSError):
                        return self.redirect('/workspace#today-notion-not-connected')
                    return self.redirect('/workspace#today')
                if path in {'/api/founder-intelligence/notion', '/api/founder-intelligence/notion/review'}:
                    def notion_read(owner, caps):
                        result = (notion_connection.review(owner) if path.endswith('/review')
                            else notion_connection.status(owner))
                        return self.respond(200, {**result, 'csrf': csrf})
                    return self.selected(notion_read)
            if path == '/oauth/x/callback':
                try:
                    flow.callback(urlsplit(self.path).query, browser)
                    return self.redirect('/onboarding#connected')
                except Refused:
                    return self.redirect('/onboarding#authorization-not-completed')
            if path == '/api/founder-onboarding':
                return self.respond(200, {**flow.public(), 'csrf': csrf, 'owner': 'founder-test', 'manifest_sha256': registry.catalog()['manifest_sha256'], 'source_context_available':source_context is not None})
            if source_context and path in {'/api/founder-sources','/api/founder-sources/usage'}:
                def source_read(owner,caps):
                    if path.endswith('/usage'):
                        cid=parse_qs(urlsplit(self.path).query).get('conversation_id',[''])[0]
                        if not cid or len(cid)>100:raise ValueError('Choose the existing conversation.')
                        return self.respond(200,source_context.usage(owner,cid))
                    return self.respond(200,source_context.list(owner))
                return self.selected(source_read)
            if marketing_posts and path == '/api/founder-posts/state':
                def post_state(owner, caps):
                    marketing_posts.require_owner(owner)
                    from src.posts import WritingStore, valid_id
                    identifier = parse_qs(urlsplit(self.path).query).get('draft_id', [''])[0]
                    valid_id(identifier)
                    return self.respond(200, marketing_posts.context(WritingStore(owner.db).get(identifier)))
                return self.selected(post_state)
            if conversation_ai and hasattr(conversation_ai, 'writing') and path == '/api/founder-writing':
                def writing_state(owner, caps):
                    cid = parse_qs(urlsplit(self.path).query).get('conversation_id', [''])[0]
                    from src.posts import valid_id
                    valid_id(cid)
                    return self.respond(200, {**conversation_ai.writing.state(owner, cid), 'csrf': csrf})
                return self.selected(writing_state)
            assets = {'/onboarding.js': 'onboarding.js', '/onboarding.css': 'onboarding.css', '/onboarding-handoff.js': 'handoff.js',
                '/founder-journey.js': 'journey.js', '/founder-journey.css': 'journey.css'}
            if journey:
                # Preview presentation only. Production assets and code pins stay
                # unchanged; conversation/storage/speech APIs are the existing ACC ones.
                assets['/today-conversation.js'] = 'compact-today.js'
                assets['/founder-journey.js'] = 'compact-context.js'
            if conversation_ai:
                assets['/research-conversation.js'] = 'conversation-request.js'
            if source_context:
                assets['/founder-sources.js']='source-context.js'
            if marketing_posts:
                assets['/marketing-posts.js']='marketing-posts.js'
                if hasattr(conversation_ai, 'writing'):
                    assets['/founder-writing.js'] = 'writing-system.js'
            if notion_connection:
                assets['/founder-notion.js'] = 'notion-intelligence.js'
            if conversation_ai and (conversation_ai.fixture or conversation_ai.real_armed or getattr(conversation_ai, 'daily_marketing', False)) and path == '/native-brain-dump.js':
                # Same native composer and approval controls; fixture labels may
                # never pretend a network/model response actually occurred.
                from src.server import STATIC as APP_STATIC
                body = (APP_STATIC / 'native-brain-dump.js').read_text(encoding='utf8')
                if conversation_ai.fixture:
                    body = body.replace('OpenAI', 'the synthetic fixture (not AI)').replace('AI reply saved with ', 'Synthetic fixture reply saved with ')
                    body = body.replace('store:false does not promise zero provider retention.', 'This fixture stays local; no provider receives these words.')
                else:
                    from .evaluation_ui import native_evaluation_script
                    body = native_evaluation_script(body)
                if marketing_posts:
                    from .marketing_posts import native_posts_script
                    body = native_posts_script(body)
                return self.respond(200, body.encode(), 'text/javascript; charset=utf-8')
            if path in assets:
                if path == '/research-conversation.js' and getattr(conversation_ai, 'daily_marketing', False):
                    body = 'globalThis.ACCDailyMarketing=true;\n' + (STATIC / assets[path]).read_text(encoding='utf8')
                    return self.respond(200, body.encode(), 'text/javascript; charset=utf-8')
                if path == '/research-conversation.js' and hasattr(conversation_ai, 'client_binding'):
                    # Only an explicitly armed r2 controller supplies this exact
                    # question/selection. No ticket, consent or call is created.
                    body = 'globalThis.ACCReviewedEvaluation=' + json.dumps(conversation_ai.client_binding()) + ';\n'
                    body += (STATIC / assets[path]).read_text(encoding='utf8')
                    return self.respond(200, body.encode(), 'text/javascript; charset=utf-8')
                kind = 'text/css' if path.endswith('.css') else 'text/javascript'
                body=(STATIC / assets[path]).read_bytes()
                if path == '/marketing-posts.js' and hasattr(conversation_ai, 'writing'):
                    body = b'globalThis.ACCWritingSystemEnabled=true;\n' + body
                if notion_connection and path == '/founder-sources.js':
                    body = b'globalThis.ACCNotionIntelligenceEnabled=true;\n' + body
                if source_context and path=='/today-conversation.js':body=b'globalThis.ACCSourceContextEnabled=true;\n'+body
                if path == '/onboarding-handoff.js' and getattr(conversation_ai, 'daily_marketing', False):
                    label = (b'Isolated founder test - paid AI disabled' if not conversation_ai.real_armed
                        else b'Isolated founder test - paid AI requires consent')
                    body = body.replace(b'Isolated founder test \xc2\xb7 no paid AI', label)
                return self.respond(200, body, kind + '; charset=utf-8')
            if path == '/workspace':
                if not flow.data['confirmed']:
                    return self.redirect('/onboarding')
                from src.server import STATIC as APP_STATIC
                page = (APP_STATIC / 'index.html').read_text(encoding='utf8')
                page = page.replace('<script defer src="/app.js"></script>', '<script defer src="/onboarding-handoff.js"></script>')
                if journey:
                    page = page.replace('</head>', '<link rel="stylesheet" href="/founder-journey.css"><script defer src="/founder-journey.js"></script></head>')
                if conversation_ai:
                    page = page.replace('</head>', '<script defer src="/research-conversation.js"></script></head>')
                if marketing_posts:
                    page = page.replace('</head>', '<script defer src="/marketing-posts.js"></script></head>')
                    if hasattr(conversation_ai, 'writing'):
                        page = page.replace('</head>', '<script defer src="/founder-writing.js"></script></head>')
                return self.respond(200, page.encode(), 'text/html; charset=utf-8')
            if path.startswith('/api/') and not flow.data['confirmed']:
                return self.respond(403, {'error': 'Review and confirm onboarding before entering TODAY.'})
            if journey and path in {'/api/founder-journey', '/api/today/marketing'}:
                def read(owner, caps):
                    if owner is not journey.owner:
                        return self.respond(403, {'error': 'This journey belongs only to the explicitly selected founder-test owner.'})
                    return self.respond(200, journey.view())
                return self.selected(read)
            return super().do_GET()

        def send_response(self, code, message=None):
            super().send_response(code, message)
            if getattr(self, '_set_cookie', False):
                self.send_header('Set-Cookie', 'acc_founder=' + browser + '; HttpOnly; SameSite=Lax; Path=/')

        def do_POST(self):
            if not self.local() or not self.session() or self.headers.get('Origin') != 'http://127.0.0.1:' + str(port):
                return self.respond(403, {'error': 'Same-browser local request required.'})
            path = urlsplit(self.path).path
            if conversation_ai and hasattr(conversation_ai, 'writing') and path == '/api/founder-writing/choose':
                def writing_choose(owner, caps):
                    if not flow.data['confirmed']: raise PermissionError('Confirm the selected founder profile first.')
                    length = int(self.headers.get('Content-Length', '0'))
                    if self.headers.get('Content-Type') != 'application/json' or not 0 < length <= 12000:
                        raise ValueError('Use bounded writing choice JSON.')
                    from src.posts import strict_json
                    data = strict_json(self.rfile.read(length).decode('utf8'))
                    token = data.pop('csrf', None)
                    if not isinstance(token, str) or not secrets.compare_digest(token, csrf):
                        raise PermissionError('Current same-browser writing consent is required.')
                    return self.respond(200, conversation_ai.writing.choose(owner, data))
                return self.selected(writing_choose)
            if notion_connection and path.startswith('/api/founder-intelligence/notion/'):
                def notion_write(owner, caps):
                    notion_connection.require(owner)
                    if not flow.data['confirmed']:
                        raise PermissionError('Confirm the selected founder profile first.')
                    length = int(self.headers.get('Content-Length', '0'))
                    if self.headers.get('Content-Type') != 'application/json' or not 0 < length <= 20000:
                        raise ValueError('Use bounded Notion consent JSON.')
                    from src.posts import strict_json
                    data = strict_json(self.rfile.read(length).decode('utf8'))
                    token = data.pop('csrf', None)
                    if not isinstance(token, str) or not secrets.compare_digest(token, csrf):
                        raise PermissionError('The current same-browser consent token is required.')
                    operation = path.removeprefix('/api/founder-intelligence/notion/')
                    if operation == 'connect':
                        result = notion_connection.connect(owner, data, browser)
                    elif operation in {'refresh', 'disconnect', 'approve'}:
                        result = getattr(notion_connection, operation)(owner, data)
                    else:
                        raise ValueError('Unknown Notion connection operation.')
                    return self.respond(200, result)
                return self.selected(notion_write)
            if marketing_posts and path in {'/api/founder-posts/save', '/api/founder-posts/approve'}:
                def post_write(owner, caps):
                    marketing_posts.require_owner(owner)
                    if not flow.data['confirmed']:
                        raise PermissionError('Confirm the selected founder journey first.')
                    length = int(self.headers.get('Content-Length', '0'))
                    if self.headers.get('Content-Type') != 'application/json' or not 0 < length <= 20000:
                        raise ValueError('Use bounded handoff JSON.')
                    from src.posts import strict_json
                    data = strict_json(self.rfile.read(length).decode('utf8'))
                    method = marketing_posts.save if path.endswith('/save') else marketing_posts.approve
                    return self.respond(200, method(owner, data))
                return self.selected(post_write)
            if source_context and path.startswith('/api/founder-sources/'):
                def source_write(owner,caps):
                    operation=path.removeprefix('/api/founder-sources/')
                    if operation not in {'review','approve','withdraw'}:raise ValueError('Unknown source operation.')
                    length=int(self.headers.get('Content-Length','0'))
                    if self.headers.get('Content-Type')!='application/json' or not 0<length<=196608:raise ValueError('Use bounded source JSON.')
                    data=json.loads(self.rfile.read(length))
                    try:result=getattr(source_context,operation)(owner,data)
                    except ValueError as error:return self.respond(400,{'error':str(error)})
                    return self.respond(200,result)
                return self.selected(source_write)
            if journey and path in {'/api/today/marketing/start', '/api/today/marketing/complete', '/api/today/marketing/undo', '/api/founder-journey/note'}:
                def mutate(owner, caps):
                    if owner is not journey.owner or not flow.data['confirmed']:
                        return self.respond(403, {'error': 'Confirm the selected founder journey first.'})
                    length = int(self.headers.get('Content-Length', '0'))
                    require(self.headers.get('Content-Type') == 'application/json' and 0 < length <= 20000, 'Use bounded JSON.')
                    value = json.loads(self.rfile.read(length))
                    operation = path.rsplit('/', 1)[-1]
                    result = {'start': journey.start, 'complete': journey.complete, 'undo': journey.undo, 'note': journey.note}[operation](value)
                    return self.respond(200, result)
                return self.selected(mutate)
            if not path.startswith('/api/founder-onboarding/'):
                if not flow.data['confirmed']:
                    return self.respond(403, {'error': 'Confirm onboarding first.'})
                return super().do_POST()
            try:
                require(self.headers.get('X-ACC-Onboarding-CSRF') == csrf, 'Preview request token did not match.')
                require(self.headers.get('Content-Type') == 'application/json', 'Use a JSON request.')
                length = int(self.headers.get('Content-Length', '0'))
                require(0 < length <= 20000, 'Onboarding request exceeded its bound.')
                value = json.loads(self.rfile.read(length))
                operation = path.removeprefix('/api/founder-onboarding/')
                if operation == 'configure' and set(value) == {'client_id'}:
                    flow.configure(value['client_id'])
                elif operation == 'connect' and value == {}:
                    return self.respond(200, {'authorization_url': flow.begin(browser)})
                elif operation == 'profile' and value == {}:
                    flow.read_profile()
                elif operation == 'answers':
                    flow.update(value)
                elif operation == 'confirm':
                    if journey:
                        flow.confirm(value)
                    elif value == {'confirmed': True}:
                        flow.confirm(lambda answers: handoff(registry.owners['founder-test'], answers))
                    else:
                        raise Refused('Confirm the displayed context.')
                elif operation == 'disconnect' and value == {}:
                    flow.disconnect()
                elif operation == 'stop-preview' and journey and value == {'stop': True}:
                    self.respond(200, {'stopping_preview': True})
                    threading.Thread(target=self.server.shutdown, daemon=True).start()
                    return
                else:
                    raise Refused('Unknown onboarding operation.')
                return self.respond(200, flow.public())
            except Refused as error:
                return self.respond(400, {'error': str(error)})
            except Exception:
                return self.respond(400, {'error': 'The local step could not finish. Your draft is kept; no automatic retry occurred.'})

        def do_PATCH(self):
            if not self.local() or not self.session() or self.headers.get('Origin') != 'http://127.0.0.1:' + str(port) or not flow.data['confirmed']:
                return self.respond(403, {'error': 'Confirmed same-browser local request required.'})
            return super().do_PATCH()
    return Handler


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--approve-one-profile-read-usd-0-010', action='store_true', help='Only after separate founder spending approval: reserve at most ONE GET /2/users/me attempt. No automatic read.')
    parser.add_argument('--resume', type=Path, help='Exact previously created protected founder preview directory; no token vault is read.')
    parser.add_argument('--research-conversation-fixture', action='store_true', help='Explicit synthetic provider evaluation; no real model, credentials or network. Disabled by default.')
    parser.add_argument('--source-context-preview',action='store_true',help='Explicit local selected-file review using existing owner records. No provider permission; incompatible with the frozen r2 review.')
    parser.add_argument('--research-real-review', type=Path, help='Separately approved exact one-request runtime review; no automatic allowance creation or API call.')
    parser.add_argument('--approve-research-real', help='Exact digest of the enabled versioned review, after separate founder activation approval.')
    parser.add_argument('--prepare-research-real-allowance', action='store_true', help='Separate approved operator step: create only the new one-attempt ledger, without starting or calling a provider.')
    parser.add_argument('--daily-marketing-review', type=Path, help='Separate reviewed finite marketing-session budget; no frozen question or automatic ledger creation.')
    parser.add_argument('--approve-daily-marketing', help='Separately approved enabled daily-marketing review digest. Every Send still requires exact in-app consent.')
    parser.add_argument('--paid-ai-disabled-review', type=Path, help='Separate code-pinned UI startup only; retains expired allowance and blocks all paid AI.')
    parser.add_argument('--approve-paid-ai-disabled', help='Exact disabled-startup review digest; never authorizes a provider call.')
    parser.add_argument('--notion-intelligence-review', type=Path, help='Separately approved exact-three-page 8023 connection ceiling. No OAuth or page read on startup.')
    parser.add_argument('--approve-notion-intelligence', help='Exact reviewed connection-ceiling digest; owner consent is still required in the browser.')
    args = parser.parse_args()
    from tools.hosted_runtime import bootstrap, shutdown_signals
    with bootstrap():
        from tools.founder_onboarding.oauth import require
        from tools.founder_onboarding.growth import Context, ManualFlow, JourneyMarketing
        require(not args.approve_one_profile_read_usd_0_010, 'Paid X reads are deferred for the manual journey.')
        require(bool(args.research_real_review) == bool(args.approve_research_real), 'Provide both exact real-evaluation review and explicit approval, or neither.')
        require(not args.research_real_review or (args.resume and not args.research_conversation_fixture), 'Real evaluation requires the existing isolated preview and cannot mix with fixtures.')
        require(not (args.source_context_preview and args.research_real_review),'Source-context changes require a fresh exact-request evaluation; the frozen r2 allowance cannot be reused.')
        require(not args.prepare_research_real_allowance or args.research_real_review, 'Allowance preparation requires its separately approved exact runtime review.')
        require(bool(args.daily_marketing_review) == bool(args.approve_daily_marketing), 'Daily review and explicit digest are both required.')
        require(bool(args.paid_ai_disabled_review) == bool(args.approve_paid_ai_disabled), 'Both disabled-startup review and digest are required.')
        require(not args.paid_ai_disabled_review or args.daily_marketing_review, 'Disabled startup must retain the original daily review.')
        require(not args.daily_marketing_review or (args.resume and not args.research_real_review and not args.research_conversation_fixture
            and not args.prepare_research_real_allowance), 'Daily mode cannot reuse frozen evaluations or synthetic fixtures.')
        require(bool(args.notion_intelligence_review) == bool(args.approve_notion_intelligence), 'Both the Notion ceiling and reviewed digest are required.')
        require(not args.notion_intelligence_review or (args.resume and not args.research_real_review
            and not args.research_conversation_fixture and (args.source_context_preview or args.daily_marketing_review)),
            'Notion uses the existing owner source workflow, never a frozen evaluation or fixture.')
        folder = private_directory(ROOT / '.tmp', resume=args.resume)
        research_policy = research_egress = None
        if args.research_real_review:
            from tools.founder_onboarding.real_evaluation import load_review, EvaluationEgress
            research_policy = load_review(folder, args.research_real_review, args.approve_research_real)
            research_egress = EvaluationEgress(research_policy)
        daily_policy = None
        if args.daily_marketing_review:
            from tools.founder_onboarding.daily_marketing import load_review
            from tools.founder_onboarding.real_evaluation import EvaluationEgress
            daily_policy = load_review(folder, args.daily_marketing_review, args.approve_daily_marketing,
                disabled_startup_path=args.paid_ai_disabled_review, disabled_startup_sha256=args.approve_paid_ai_disabled)
            research_egress = None if args.paid_ai_disabled_review else EvaluationEgress(daily_policy)
        notion_deployment = notion_egress = None
        if args.notion_intelligence_review:
            from .notion_connection import load_deployment
            from .notion_transport import DeferredNotionEgress
            notion_deployment = load_deployment(folder, args.notion_intelligence_review, args.approve_notion_intelligence)
            notion_egress = DeferredNotionEgress()
        names = ('preview-history', 'founder-test', 'preview-native-two', 'preview-writing')
        databases = [folder / (name + suffix + '.sqlite3') for name in names for suffix in ('', '-backup')]
        install_isolation(folder, databases, research_egress=research_egress, notion_egress=notion_egress)
        registry = resume_owners(folder) if args.resume else create_owners(folder)
        context = Context(registry.owners['founder-test'])
        flow = ManualFlow(context)
        journey = JourneyMarketing(registry.owners['founder-test'], context)
        source_context=None
        if args.source_context_preview:
            from tools.founder_onboarding.source_context import SourceContext
            source_context=SourceContext(registry.owners['founder-test'])
        if args.prepare_research_real_allowance:
            from tools.founder_onboarding.real_evaluation import prepare_allowance
            prepare_allowance(research_policy, registry.owners['founder-test'], journey)
            print('Approved one-attempt ledger prepared. No service started, key read or API request made.', flush=True)
            return
        conversation_ai = None
        if args.research_conversation_fixture:
            from tools.founder_onboarding.conversation_ai import fixture_controller
            conversation_ai = fixture_controller(registry, folder,source_context=source_context)
        if research_policy:
            from tools.founder_onboarding.real_evaluation import controller_for
            conversation_ai = controller_for(registry, research_policy, research_egress)
            if research_policy.record['version']==3:
                source_context=conversation_ai.source_context
        marketing_posts = None
        if daily_policy:
            from tools.founder_onboarding.daily_marketing import controller_for
            from tools.founder_onboarding.marketing_posts import MarketingPosts
            conversation_ai = controller_for(registry, daily_policy, research_egress)
            source_context = conversation_ai.source_context
            marketing_posts = MarketingPosts(registry.owners['founder-test'])
        notion_connection = None
        if notion_deployment:
            from .notion_connection import NotionConnection
            require(notion_deployment.value['manifest_sha256'] == registry.catalog()['manifest_sha256'], 'Notion owner manifest changed.')
            notion_connection = NotionConnection(registry.owners['founder-test'], notion_deployment)
            notion_egress.target = notion_connection.egress
            if conversation_ai:
                conversation_ai.intelligence.sync = notion_connection.sync
        with FounderPreviewServer(('127.0.0.1', 8023), make_handler(registry, flow, journey=journey, conversation_ai=conversation_ai,source_context=source_context,marketing_posts=marketing_posts,notion_connection=notion_connection), max_requests=8) as server:
            shutdown_signals(server)
            print('Founder onboarding: http://127.0.0.1:8023/onboarding', flush=True)
            print('Callback: http://127.0.0.1:8023/oauth/x/callback', flush=True)
            print(('Resumed' if args.resume else 'New') + ' isolated protected data: ' + str(folder), flush=True)
            print('Paid AI disabled; original allowance and expiry unchanged.' if args.paid_ai_disabled_review else
                'Daily marketing requires fresh exact-request consent for each Send; no API call on startup.' if daily_policy else
                'One frozen advisory request requires exact in-app consent; no API call on startup.' if research_policy else
                'Manual onboarding and growth plan; X/OAuth, paid reads and model runtimes deferred. Existing token files untouched.', flush=True)
            server.serve_forever()


if __name__ == '__main__':
    main()
