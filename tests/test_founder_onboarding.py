"""Focused tests: disposable owners and mocked X responses; no paid requests."""
import copy
import io
import json
import secrets
import tempfile
import unittest
from contextlib import closing
from http.client import parse_headers
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import parse_qs, urlsplit
from unittest.mock import Mock

from tools.founder_onboarding.oauth import Flow, Refused, CALLBACK, PROFILE_URL, TOKEN_URL
from tools.founder_onboarding.runtime import ProtectedStore, create_owners, handoff, make_handler, x_request
from tools.hosted_runtime import bootstrap

SYNTHETIC_ROOT = Path(__file__).resolve().parents[1] / '.test-tmp/founder-onboarding-tests'
SYNTHETIC_ROOT.mkdir(parents=True, exist_ok=True)


class MemoryStore:
    def save(self, value):
        self.value = copy.deepcopy(value)


class OAuthTests(unittest.TestCase):
    def setUp(self):
        self.transport = Mock(return_value={'access_token': 'synthetic-secret', 'token_type': 'bearer',
            'expires_in': 7200, 'scope': 'tweet.read users.read'})
        self.store = MemoryStore()
        self.flow = Flow(self.store, self.transport, clock=lambda: 1000)
        self.flow.configure('synthetic-public-client')

    def authorize(self, browser='browser'):
        query = parse_qs(urlsplit(self.flow.begin(browser)).query)
        self.flow.callback('code=synthetic&state=' + query['state'][0], browser)
        return query

    def test_real_flow_constructs_s256_minimal_scopes_and_exact_callback(self):
        query = self.authorize()
        self.assertEqual(query['redirect_uri'], [CALLBACK])
        self.assertEqual(query['code_challenge_method'], ['S256'])
        self.assertEqual(query['scope'], ['tweet.read users.read'])
        self.assertEqual(len(query['code_challenge'][0]), 43)
        url, body, headers = self.transport.call_args.args
        self.assertEqual(url, TOKEN_URL)
        self.assertEqual(parse_qs(body.decode())['redirect_uri'], [CALLBACK])
        self.assertNotIn('synthetic-secret', json.dumps(self.flow.public()))
        self.assertTrue(self.flow.public()['authorized'])
        self.assertFalse(self.flow.public()['identity_verified'])

    def test_wrong_browser_state_expiry_duplicates_and_replay_do_not_exchange(self):
        query = parse_qs(urlsplit(self.flow.begin('correct-browser')).query)
        for callback, browser in [('state=wrong&code=x', 'correct-browser'),
                ('state=' + query['state'][0] + '&code=x', 'wrong-browser'),
                ('state=' + query['state'][0] + '&code=x&code=y', 'correct-browser')]:
            with self.assertRaises(Refused):
                self.flow.callback(callback, browser)
        self.transport.assert_not_called()
        self.flow.clock = lambda: 1700
        with self.assertRaises(Refused):
            self.flow.callback('state=' + query['state'][0] + '&code=x', 'correct-browser')
        self.transport.assert_not_called()
        self.flow.clock = lambda: 1000
        self.authorize()
        with self.assertRaises(Refused):
            self.flow.callback('state=' + query['state'][0] + '&code=x', 'browser')
        self.assertEqual(self.transport.call_count, 1)

    def test_denial_and_excess_scope_do_not_establish_authorization(self):
        query = parse_qs(urlsplit(self.flow.begin('browser')).query)
        with self.assertRaises(Refused):
            self.flow.callback('state=' + query['state'][0] + '&error=access_denied', 'browser')
        self.transport.assert_not_called()
        self.transport.return_value['scope'] += ' tweet.write'
        with self.assertRaises(Refused):
            self.authorize()
        self.assertFalse(self.flow.connected())

    def test_billable_read_blocked_even_after_oauth_authorization(self):
        self.authorize()
        with self.assertRaisesRegex(Refused, 'spending approval'):
            self.flow.read_profile()
        self.assertEqual(self.transport.call_count, 1)  # Token exchange only.
        self.assertEqual(self.flow.suggestions(), [])

    def test_future_approved_read_reserves_one_attempt_and_never_retries(self):
        self.authorize()
        self.flow.profile_read_approved = True
        self.transport.side_effect = Refused('Synthetic ambiguous network failure')
        with self.assertRaises(Refused):
            self.flow.read_profile()
        self.assertEqual(self.store.value['profile_attempts'], 1)
        self.assertEqual(self.transport.call_args.args[0], PROFILE_URL)
        with self.assertRaisesRegex(Refused, 'one profile attempt'):
            self.flow.read_profile()
        self.assertEqual(self.transport.call_count, 2)

    def test_profile_suggestions_are_tentative_user_edits_remain_authoritative(self):
        self.authorize()
        self.flow.profile_read_approved = True
        self.transport.return_value = {'data': {'id': '123', 'name': 'Synthetic X Name', 'username': 'synthetic', 'description': 'Writer building products'}}
        answers = self.flow.public()['answers']
        answers.update(name='My explicit name', purpose='Something else', interests=['My chosen craft'])
        self.flow.update(answers)
        self.flow.read_profile()
        self.assertIn('Writing', self.flow.suggestions())
        self.assertEqual(self.flow.public()['answers'], answers)
        self.assertTrue(self.flow.public()['identity_verified'])

    def test_confirm_requires_authorization_and_is_idempotent(self):
        answers = self.flow.public()['answers']
        answers.update(name='Synthetic founder', purpose='Product or service')
        self.flow.update(answers)
        write = Mock(return_value='existing-native-conversation')
        with self.assertRaises(Refused):
            self.flow.confirm(write)
        write.assert_not_called()
        self.authorize()
        a = self.flow.confirm(write)
        self.assertEqual(self.flow.confirm(write), a)
        write.assert_called_once()
        with self.assertRaises(Refused):
            self.flow.update(answers)

    def test_arbitrary_external_transport_endpoints_refused_before_network(self):
        with self.assertRaises(Refused):
            x_request('https://example.invalid', None, {})
        with self.assertRaises(Refused):
            x_request('https://api.x.com/2/tweets', b'{}', {})

    def test_encrypted_store_never_writes_plaintext(self):
        with tempfile.TemporaryDirectory(dir=SYNTHETIC_ROOT) as folder:
            path = Path(folder) / 'new.dpapi'
            protect = Mock(return_value=b'protected synthetic data')
            ProtectedStore(path, protect).save({'access_token': 'synthetic secret'})
            self.assertEqual(path.read_bytes(), b'protected synthetic data')
            self.assertNotIn(b'synthetic secret', path.read_bytes())
            self.assertEqual(len(list(Path(folder).iterdir())), 1)


class NativeIntegrationTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='acc-onboarding-synthetic-', dir=SYNTHETIC_ROOT)
        self.addCleanup(self.temp.cleanup)
        self.context = bootstrap()
        self.context.__enter__()
        self.addCleanup(self.context.__exit__, None, None, None)
        self.registry = create_owners(Path(self.temp.name))
        self.addCleanup(self.close_owners)

    def close_owners(self):
        for owner in self.registry.owners.values():
            pin = getattr(owner.db, '_readonly_pin', None)
            if pin:
                pin.close()

    def test_actual_native_handoff_is_once_only_and_today_knows_confirmed_context(self):
        answers = {'name': 'Synthetic tester', 'purpose': 'Product or service',
            'purpose_detail': 'My 60-day marketing goal is to understand problems of solo shop owners.',
            'interests': ['Customer research'], 'inspirations': [], 'resources': []}
        owner = self.registry.owners['founder-test']
        cid = handoff(owner, answers)
        self.assertEqual(handoff(owner, answers), cid)
        view = owner.native.get_conversation(cid)
        self.assertEqual(len(view['turns']), 2)
        self.assertIn('understand problems of solo shop owners', view['turns'][0]['text'])
        from src.today_marketing import TodayMarketing
        today = TodayMarketing(owner).view()
        self.assertEqual(today['objective']['days'], 60)
        self.assertEqual(TodayMarketing(self.registry.owners['preview-native-two']).view()['objective'], None)
        changed = {**answers, 'name': 'Different'}
        with self.assertRaises(Refused):
            handoff(owner, changed)

    def test_http_origin_session_csrf_callback_and_disabled_cost_gate(self):
        flow = Flow(MemoryStore(), Mock())
        Handler = make_handler(self.registry, flow)
        class Connection:
            def __init__(self, raw):
                self.raw, self.output = io.BytesIO(raw), bytearray()
            def makefile(self, *args):
                return self.raw
            def sendall(self, value):
                self.output.extend(value)
        def request(path, method='GET', body=None, cookie='', origin=None, csrf=None, host='127.0.0.1:8023'):
            data = json.dumps(body).encode() if body is not None else b''
            headers = {'Host': host, 'Connection': 'close'}
            if cookie: headers['Cookie'] = cookie
            if origin: headers['Origin'] = origin
            if csrf: headers['X-ACC-Onboarding-CSRF'] = csrf
            if data: headers.update({'Content-Type': 'application/json', 'Content-Length': str(len(data))})
            raw = (method + ' ' + path + ' HTTP/1.1\r\n' + ''.join(k + ': ' + v + '\r\n' for k, v in headers.items()) + '\r\n').encode() + data
            con = Connection(raw)
            Handler(con, ('127.0.0.1', 1), SimpleNamespace(server_address=('127.0.0.1', 8023)))
            output = bytes(con.output)
            status = int(output.split(b' ', 2)[1])
            return status, output
        status, raw = request('/onboarding')
        self.assertEqual(status, 200)
        cookie = next(line.decode().split(': ', 1)[1].split(';')[0] for line in raw.split(b'\r\n') if line.startswith(b'Set-Cookie:'))
        self.assertIn(b'HttpOnly; SameSite=Lax', raw)
        self.assertEqual(request('/api/founder-onboarding')[0], 403)
        self.assertEqual(request('/onboarding', host='evil.invalid')[0], 403)
        status, raw = request('/api/founder-onboarding', cookie=cookie)
        state = json.loads(raw.split(b'\r\n\r\n')[1])
        self.assertNotIn('client_id', state)
        self.assertEqual(request('/api/founder-onboarding/profile', 'POST', {}, cookie, 'https://evil.invalid', state['csrf'])[0], 403)
        self.assertEqual(request('/api/founder-onboarding/profile', 'POST', {}, cookie, 'http://127.0.0.1:8023', 'wrong')[0], 400)
        self.assertEqual(request('/api/founder-onboarding/profile', 'POST', {}, cookie, 'http://127.0.0.1:8023', state['csrf'])[0], 400)
        flow.transport.assert_not_called()
        self.assertEqual(request('/api/sessions', 'PATCH', {}, '', 'http://127.0.0.1:8023')[0], 403)
        self.assertEqual(request('/oauth/x/callback?code=secret&state=wrong', cookie=cookie)[0], 303)
        self.assertNotIn(b'code=secret', request('/oauth/x/callback?code=secret&state=wrong', cookie=cookie)[1])


if __name__ == '__main__':
    unittest.main(verbosity=2)
