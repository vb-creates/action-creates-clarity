"""Public-client X PKCE, strict cost boundary, and explicit onboarding evidence."""
import base64
import copy
import hashlib
import json
import re
import secrets
import threading
import time
from datetime import datetime, timezone
from urllib.parse import parse_qs, urlencode

ORIGIN = 'http://127.0.0.1:8023'
CALLBACK = ORIGIN + '/oauth/x/callback'
SCOPES = {'tweet.read', 'users.read'}
TOKEN_URL = 'https://api.x.com/2/oauth2/token'
PROFILE_URL = 'https://api.x.com/2/users/me?user.fields=description'
PROFILE_PLAN = {'method': 'GET', 'endpoint': PROFILE_URL, 'maximum_requests': 1,
    'maximum_user_resources': 1, 'maximum_estimate_usd': '0.010', 'scopes': sorted(SCOPES),
    'expansions': [], 'automatic_retry': False, 'approved': False,
    'pricing_source': 'https://docs.x.com/x-api/getting-started/pricing'}


class Refused(RuntimeError):
    """Content-free local diagnostics; never include tokens or remote error bodies."""


def require(value, message):
    if not value:
        raise Refused(message)


def stamp():
    return datetime.now(timezone.utc).isoformat()


class Flow:
    def __init__(self, store, transport, *, clock=time.time, profile_read_approved=False):
        self.store, self.transport, self.clock = store, transport, clock
        self.profile_read_approved = profile_read_approved
        self.pending = None
        self.lock = threading.RLock()
        self.data = {'client_id': '', 'token': None, 'profile': None, 'profile_attempts': 0,
            'answers': {'name': '', 'purpose': '', 'purpose_detail': '', 'interests': [], 'inspirations': [], 'resources': []},
            'confirmed': None}

    def save(self):
        self.store.save(self.data)

    def configure(self, client_id):
        with self.lock:
            require(not self.data['token'] and not self.pending, 'Disconnect the current authorization before changing apps.')
            require(isinstance(client_id, str) and re.fullmatch(r'[A-Za-z0-9_-]{8,512}', client_id), 'Enter the OAuth 2.0 public Client ID from your own Native App.')
            self.data['client_id'] = client_id
            self.save()

    def begin(self, browser):
        with self.lock:
            require(bool(self.data['client_id']), 'Configure your X Native App Client ID first.')
            require(not self.data['confirmed'], 'This onboarding was confirmed; a separate test runtime is needed for another identity.')
            verifier = secrets.token_urlsafe(48)
            state = secrets.token_urlsafe(32)
            self.pending = {'state': state, 'verifier': verifier, 'created': self.clock(), 'browser': browser}
            challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b'=').decode()
            return 'https://x.com/i/oauth2/authorize?' + urlencode({'response_type': 'code',
                'client_id': self.data['client_id'], 'redirect_uri': CALLBACK, 'scope': 'tweet.read users.read',
                'state': state, 'code_challenge': challenge, 'code_challenge_method': 'S256'})

    def callback(self, query, browser):
        with self.lock:
            fields = parse_qs(query, keep_blank_values=True)
            pending = self.pending
            require(pending and 0 <= self.clock() - pending['created'] <= 600, 'Authorization expired. Start Connect X again.')
            require(not set(fields) - {'state', 'code', 'error', 'error_description'} and all(len(v) == 1 for v in fields.values()), 'Invalid authorization callback.')
            require(secrets.compare_digest(browser, pending['browser']) and
                secrets.compare_digest(fields.get('state', [''])[0], pending['state']), 'Authorization state or browser did not match.')
            self.pending = None  # Consume before any exchange, including denial/failure.
            require('error' not in fields, 'X authorization was declined or unavailable. You can try Connect X again.')
            code = fields.get('code', [''])[0]
            require(0 < len(code) <= 4096, 'Authorization code is absent or invalid.')
            value = self.transport(TOKEN_URL, urlencode({'grant_type': 'authorization_code', 'code': code,
                'client_id': self.data['client_id'], 'redirect_uri': CALLBACK, 'code_verifier': pending['verifier']}).encode(),
                {'Content-Type': 'application/x-www-form-urlencoded'})
            require(isinstance(value, dict) and str(value.get('token_type', '')).lower() == 'bearer'
                and isinstance(value.get('access_token'), str) and 1 <= len(value['access_token']) <= 8192
                and set(str(value.get('scope', '')).split()) == SCOPES
                and type(value.get('expires_in')) is int and 0 < value['expires_in'] <= 86400, 'X token response did not match the requested read-only authorization.')
            self.data['token'] = {'access_token': value['access_token'], 'expires_at': self.clock() + value['expires_in'], 'scopes': sorted(SCOPES)}
            self.data['profile'] = None
            self.save()

    def connected(self):
        token = self.data['token']
        return bool(token and token['expires_at'] > self.clock())

    def read_profile(self):
        with self.lock:
            require(self.profile_read_approved, 'A billable profile read needs separate founder spending approval. No request was sent.')
            require(self.connected(), 'Authorize X again; the short-lived grant has expired or is missing.')
            require(self.data['profile_attempts'] == 0, 'This runtime already used its one profile attempt; no retry is authorized.')
            self.data['profile_attempts'] = 1
            self.save()  # Durable reservation before any possibly billable request.
            value = self.transport(PROFILE_URL, None, {'Authorization': 'Bearer ' + self.data['token']['access_token']})
            user = value.get('data', {})
            require(isinstance(user.get('id'), str) and re.fullmatch(r'[0-9]{1,30}', user['id']) and
                isinstance(user.get('username'), str) and re.fullmatch(r'[A-Za-z0-9_]{1,15}', user['username']) and
                isinstance(user.get('name'), str) and 0 < len(user['name']) <= 100 and
                isinstance(user.get('description', ''), str) and len(user.get('description', '')) <= 1000,
                'X profile response could not be validated. No retry was made.')
            self.data['profile'] = {k: user.get(k, '') for k in ('id', 'name', 'username', 'description')}
            self.data['profile']['retrieved_at'] = stamp()
            self.data['profile']['source'] = PROFILE_URL
            self.save()

    def suggestions(self):
        profile = self.data['profile']
        if not profile:
            return []
        bio = profile['description'].lower()
        terms = [('Artificial intelligence', r'\b(?:ai|artificial intelligence|machine learning)\b'),
            ('Building products', r'\b(?:builder|building|founder|products?|saas)\b'),
            ('Writing', r'\b(?:writing|writer|newsletter|author)\b'),
            ('Design', r'\b(?:design|designer|ux)\b'), ('Marketing', r'\b(?:marketing|marketer)\b')]
        return [name for name, pattern in terms if re.search(pattern, bio)]

    def public(self):
        with self.lock:
            return {'configured': bool(self.data['client_id']), 'callback': CALLBACK, 'authorized': self.connected(),
                'identity_verified': bool(self.data['profile']), 'profile': copy.deepcopy(self.data['profile']),
                'suggested_interests': self.suggestions(), 'answers': copy.deepcopy(self.data['answers']),
                'confirmed': copy.deepcopy(self.data['confirmed']), 'profile_plan': {**PROFILE_PLAN,
                    'approved': self.profile_read_approved, 'attempted': bool(self.data['profile_attempts'])}}

    def update(self, answers):
        with self.lock:
            require(not self.data['confirmed'], 'Confirmed onboarding is retained. Continue in TODAY; nothing was overwritten.')
            require(isinstance(answers, dict) and set(answers) == set(self.data['answers']), 'Use the exact onboarding fields.')
            for key, bound in (('name', 100), ('purpose', 100), ('purpose_detail', 1500)):
                require(isinstance(answers[key], str) and len(answers[key]) <= bound, 'Onboarding answer exceeds its bound.')
            for key, count, bound in (('interests', 12, 100), ('inspirations', 8, 15), ('resources', 8, 1000)):
                require(isinstance(answers[key], list) and len(answers[key]) <= count and all(isinstance(v, str)
                    and 0 < len(v.strip()) <= bound for v in answers[key]), 'Onboarding list exceeds its bound.')
                require(len(set(answers[key])) == len(answers[key]), 'Duplicate onboarding entries are not saved.')
            require(all(re.fullmatch(r'[A-Za-z0-9_]{1,15}', v) for v in answers['inspirations']), 'Use X handles only; profiles have not been looked up.')
            self.data['answers'] = copy.deepcopy(answers)
            self.save()

    def confirm(self, write_confirmation):
        with self.lock:
            require(self.connected(), 'Real X authorization is required before beginning this founder test.')
            require(self.data['answers']['name'].strip() and self.data['answers']['purpose'].strip(), 'Confirm your name and reason for joining.')
            if self.data['confirmed']:
                return self.data['confirmed']
            # A fixed per-runtime confirmation ID makes the DB handoff idempotent
            # even if encrypted-state persistence fails after the native commit.
            receipt = write_confirmation(copy.deepcopy(self.data['answers']))
            self.data['confirmed'] = {'at': stamp(), 'receipt': receipt, 'identity_verified': bool(self.data['profile'])}
            self.save()
            return self.data['confirmed']

    def disconnect(self):
        with self.lock:
            self.pending = None
            self.data['token'] = None
            self.save()
